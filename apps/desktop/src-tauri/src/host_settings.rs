// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Settings owned by the SSH login. A fresh channel consults the selected
//! saved host's current authorization before a read, write or reset.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError, Weak};

use tokio::sync::Mutex as AsyncMutex;

use tauminus_agents::{AgentScreens, RuleSet};
use tauminus_app::SshHosts;
use tauminus_app::ports::{HostSettingsChannel, SftpPort};
use tauminus_app::settings::SettingsBook;
use tauminus_domain::settings::{HostPreference, MAX_VALUE_BYTES};
use tauminus_domain::{HostId, HostRef};

use crate::ipc::{CommandError, ErrorCode};
use crate::settings::{
    ApplyModeSpec, SettingKindSpec, SettingSourceSpec, SettingValueSpec, SettingView, Whole,
    list_for,
};

#[derive(Clone)]
pub(crate) struct HostSettings {
    hosts: Option<Arc<SshHosts>>,
    screens: Arc<AgentScreens>,
    updates: Arc<Mutex<HashMap<HostId, Weak<AsyncMutex<()>>>>>,
}

fn invalid(reason: impl ToString) -> CommandError {
    CommandError::new(ErrorCode::InvalidArgument, reason.to_string())
}

fn unavailable(reason: impl ToString) -> CommandError {
    CommandError::new(ErrorCode::Unavailable, reason.to_string())
}

impl HostSettings {
    pub(crate) fn new(hosts: Option<Arc<SshHosts>>, screens: Arc<AgentScreens>) -> Self {
        Self {
            hosts,
            screens,
            updates: Arc::default(),
        }
    }

    // Finish a read and its evaluator update before a later local edit or
    // reconnect can replace it. Other hosts never wait for this host's I/O.
    fn updates_for(&self, host: &HostId) -> Arc<AsyncMutex<()>> {
        let mut updates = self.updates.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(held) = updates.get(host).and_then(Weak::upgrade) {
            return held;
        }
        updates.retain(|_, lock| lock.strong_count() > 0);
        let lock = Arc::new(AsyncMutex::new(()));
        updates.insert(host.clone(), Arc::downgrade(&lock));
        lock
    }

    async fn channel(&self, host: &HostId) -> Result<HostSettingsChannel, CommandError> {
        self.hosts
            .as_ref()
            .ok_or_else(|| unavailable("Saved hosts are unavailable"))?
            .host_settings_channel(&HostRef::Saved(host.clone()))
            .await
            .map_err(unavailable)
    }

    pub(crate) async fn list(
        &self,
        book: &SettingsBook,
        host: Option<&HostId>,
    ) -> Result<Vec<SettingView>, CommandError> {
        let mut views = list_for(book, host);
        let Some(host) = host else { return Ok(views) };
        let updates = self.updates_for(host);
        let _order = updates.lock().await;
        // Device-owned settings remain available even with the SSH host offline.
        if let Ok(channel) = self.channel(host).await {
            for (key, value) in read_all(channel.files.as_ref()).await? {
                // Let Settings display a manually edited, invalid rule so the
                // user can repair it. Only validated text reaches the evaluator.
                if let HostPreference::ScreenRules(_) = key {
                    let set = value
                        .as_deref()
                        .and_then(|text| validate(key, text).ok().flatten());
                    self.apply_rule(host, key, set)?;
                }
                views.push(view(key, value));
            }
        }
        Ok(views)
    }

    pub(crate) async fn write(
        &self,
        host: &HostId,
        key: HostPreference,
        text: &str,
    ) -> Result<(), CommandError> {
        let set = validate(key, text)?;
        let updates = self.updates_for(host);
        let _order = updates.lock().await;
        self.channel(host)
            .await?
            .write(key, text.as_bytes())
            .await
            .map_err(unavailable)?;
        self.apply_rule(host, key, set)
    }

    pub(crate) async fn reset_group(&self, host: &HostId) -> Result<(), CommandError> {
        let updates = self.updates_for(host);
        let _order = updates.lock().await;
        let channel = self.channel(host).await?;
        for (key, value) in read_all(channel.files.as_ref()).await? {
            if value.is_some() {
                channel.write(key, &[]).await.map_err(unavailable)?;
                self.apply_rule(host, key, None)?;
            }
        }
        Ok(())
    }

    pub(crate) async fn refresh_rules(&self, host: &HostId) {
        let updates = self.updates_for(host);
        let _order = updates.lock().await;
        let Ok(channel) = self.channel(host).await else {
            return;
        };
        for cli in tauminus_domain::agent_launch::AgentCli::ALL {
            let key = HostPreference::ScreenRules(cli);
            let value = channel.files.read_host_preference(key).await;
            let set = value
                .ok()
                .flatten()
                .and_then(|text| validate(key, &text).ok().flatten());
            let _ = self.apply_rule(host, key, set);
        }
    }

    fn apply_rule(
        &self,
        host: &HostId,
        key: HostPreference,
        set: Option<RuleSet>,
    ) -> Result<(), CommandError> {
        if let HostPreference::ScreenRules(cli) = key {
            let at = HostRef::Saved(host.clone());
            if let Some(set) = set {
                self.screens
                    .set_parsed_override(at, cli.id(), set)
                    .map_err(invalid)?;
            } else if self
                .screens
                .rules_for(&at, cli.id())
                .is_some_and(|(_, overridden)| overridden)
            {
                self.screens.clear_override(&at, cli.id());
            }
        }
        Ok(())
    }
}

async fn read_all(
    channel: &dyn SftpPort,
) -> Result<Vec<(HostPreference, Option<String>)>, CommandError> {
    let mut values = Vec::new();
    for key in HostPreference::all() {
        let value = channel
            .read_host_preference(key)
            .await
            .map_err(unavailable)?;
        values.push((key, value));
    }
    Ok(values)
}

fn validate(key: HostPreference, text: &str) -> Result<Option<RuleSet>, CommandError> {
    if text.len() > MAX_VALUE_BYTES {
        return Err(invalid("Host setting exceeds 16 KiB"));
    }
    if text.is_empty() {
        return Ok(None);
    }
    match key {
        HostPreference::Runtime if matches!(text, "plain" | "tmux") => Ok(None),
        HostPreference::Runtime => Err(invalid("Choose Plain PTY or tmux")),
        HostPreference::ScreenRules(cli) => {
            let rules = RuleSet::parse(text).map_err(invalid)?;
            if rules.agent() != cli.id() {
                return Err(invalid(format!("This file must name agent {}", cli.id())));
            }
            Ok(Some(rules))
        }
    }
}

fn view(key: HostPreference, saved: Option<String>) -> SettingView {
    let (kind, default, apply) = match key {
        HostPreference::Runtime => (
            SettingKindSpec::Choice {
                options: vec!["plain".into(), "tmux".into()],
            },
            "plain",
            ApplyModeSpec::NewSessions,
        ),
        HostPreference::ScreenRules(_) => (
            SettingKindSpec::Text {
                max: Whole(16_384.0),
            },
            "",
            ApplyModeSpec::Apply,
        ),
    };
    SettingView {
        id: key.id(),
        group: "agents".into(),
        kind,
        apply,
        host: true,
        device: false,
        local_only: false,
        source: if saved.is_some() {
            SettingSourceSpec::Host
        } else {
            SettingSourceSpec::Default
        },
        value: SettingValueSpec::Text(saved.unwrap_or_else(|| default.to_owned())),
        default: SettingValueSpec::Text(default.to_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    use tauminus_agents::RuleBook;
    use tauminus_app::ports::{PaneSignal, ScreenModel};
    use tauminus_domain::TerminalSize;
    use tauminus_domain::agent_launch::AgentCli;
    use tauminus_domain::agent_status::{Evidence, ScreenReport};

    #[tokio::test]
    async fn only_validated_host_rules_reach_the_screen_evaluator() {
        let host = HostId::parse("build").unwrap();
        let at = HostRef::Saved(host.clone());
        let screens = Arc::new(AgentScreens::new(
            RuleBook::built_in(),
            tokio::runtime::Handle::current(),
        ));
        let store = HostSettings::new(None, Arc::clone(&screens));
        let key = HostPreference::ScreenRules(AgentCli::Codex);
        let file = r#"
format = 1
agent = "codex"
version = 2
[[rule]]
name = "host-build"
region = "rows"
pattern = 'build in progress'
priority = 10
activity = "working"
"#;
        assert!(validate(HostPreference::ScreenRules(AgentCli::OpenCode), file).is_err());
        assert!(validate(key, "bad rule file").is_err());
        assert!(validate(HostPreference::Runtime, "unknown").is_err());
        store
            .apply_rule(&host, key, validate(key, file).unwrap())
            .unwrap();
        assert!(screens.rules_for(&at, "codex").unwrap().1);
        assert_eq!(screens.rules_for(&at, "codex").unwrap().0.version(), 2);
        assert!(!screens.rules_for(&HostRef::Local, "codex").unwrap().1);
        let (signals, mut receiver) = tokio::sync::mpsc::channel(8);
        let tap = screens.watch(&at, "codex", TerminalSize::default(), signals);
        tap.output(b"build in progress");
        let rule = tokio::time::timeout(Duration::from_secs(5), async {
            while let Some(signal) = receiver.recv().await {
                if let PaneSignal::Evidence {
                    evidence: Evidence::Screen(_, ScreenReport::Working),
                    rule: Some(rule),
                } = signal
                {
                    return rule;
                }
            }
            panic!("the native screen evaluator stopped");
        })
        .await
        .unwrap();
        assert_eq!(
            (
                rule.agent.as_str(),
                rule.rule.as_str(),
                rule.version,
                rule.overridden
            ),
            ("codex", "host-build", 2, true)
        );
        assert_eq!(
            store.write(&host, key, "").await.unwrap_err().code,
            ErrorCode::Unavailable
        );
        assert!(screens.rules_for(&at, "codex").unwrap().1);
        store.apply_rule(&host, key, None).unwrap();
        assert!(!screens.rules_for(&at, "codex").unwrap().1);
    }
}
