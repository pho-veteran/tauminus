(() => {
 const cursor = '.xterm-rows.xterm-focus .xterm-cursor.xterm-cursor-blink';
 const find = () => document.querySelector(cursor);
 const c = find();
 if (!c || !c.isConnected) throw Error('expected live, focused blinking DOM cursor');
 const row = c.closest('.xterm-rows');
 const original = getComputedStyle(c);
 const raw = () => [getComputedStyle(c).backgroundColor, getComputedStyle(c).color];
 const animations = c.getAnimations().filter(a => a instanceof CSSAnimation);
 if (animations.length !== 1 || !/blink_block/.test(animations[0].animationName)) throw Error('unexpected cursor or animation');
 const frames = animations[0].effect.getKeyframes();
 const on = frames.find(x=>x.offset===0);
 const off = frames.find(x=>x.offset===0.5);
 if (!on || !off || !on.backgroundColor || !on.color || !off.backgroundColor || !off.color) throw Error('missing cursor keyframes');
 const owner = c.closest('.xterm'), style = document.createElement('style');
 const source = window.__benchTimerCursor;
 const anchors = () => ({rows:document.querySelectorAll('section[aria-label="Agents"] button[data-flyout-row]').length, focus:document.activeElement===owner.querySelector('textarea'), left:row.getBoundingClientRect().left, width:row.getBoundingClientRect().width, cells:row.querySelectorAll('.xterm-cursor').length});
 const anchor=anchors();
 if (anchor.rows!==564 || !anchor.focus || anchor.width<=0 || anchor.cells!==1) throw Error('cursor or Agents surface missing');
 const marker = 'data-session-clock-223';
 if (source) {
   owner.setAttribute(marker,'1');
   style.textContent = `.xterm[${marker}] ${cursor} {animation:none!important;} .xterm[${marker}="1"] ${cursor} {background-color:${on.backgroundColor}!important;color:${on.color}!important;} .xterm[${marker}="0"] ${cursor} {background-color:${off.backgroundColor}!important;color:${off.color}!important;}`;
   document.head.append(style);
 }
 const initialActivity=performance.now();
 let toggle=0;
 const tick = source ? setInterval(() => {
   toggle++;
   owner.setAttribute(marker,String(1 - toggle % 2));
 },500) : undefined;
 const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
 const initial = async () => {
   const colors = new Set;
   for(let i=0;i<9;i++){ colors.add(raw().join('/')); await sleep(137); }
   if(colors.size!==2)throw Error('cursor has '+colors.size+' visual phases');
   return [...colors].sort();
 };
 window.__sessionBlinkProof={};
 initial().then(colors=>{window.__sessionBlinkProof.start={colors,anchor};}).catch(e=>{window.__sessionBlinkProof.error=String(e);});
 window.__sessionBlinkEnd=()=>{
   initial().then(colors=>{
     const last=anchors();
     if(find()!==c || !Object.keys(anchor).every(k=>last[k]===anchor[k]))throw Error('cursor, layout or list changed during idle');
     if(JSON.stringify(colors)!==JSON.stringify(window.__sessionBlinkProof.start.colors))throw Error('cursor appearance changed');
     if(source && toggle<118)throw Error('missing visible cursor phases');
     window.__sessionBlinkProof.end={colors,anchor:last,toggle,elapsed:performance.now()-initialActivity};
     clearInterval(tick);
     owner.removeAttribute(marker);style.remove();
   }).catch(e=>{window.__sessionBlinkProof.error=String(e);});
 };
 return true;
})()
