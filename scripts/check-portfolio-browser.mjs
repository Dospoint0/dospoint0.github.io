// Node 22+; run against a bundled preview built with VITE_PROJECTION_DIAGNOSTICS=1.
// Use a dedicated Firefox with WebDriver BiDi (see check-projection-browser.mjs --help).
import assert from 'node:assert/strict';
import sharp from 'sharp';

const [site, endpoint] = process.argv.slice(2);
if (!site || !endpoint || site === '--help') {
  console.log('Usage: node scripts/check-portfolio-browser.mjs http://127.0.0.1:4178/ ws://127.0.0.1:9229/session');
  process.exit(site === '--help' ? 0 : 2);
}
const base = new URL(site);
const ws = new WebSocket(endpoint);
const errors = [];
const requests = new Map();
let sequence = 0, context, session = false;
ws.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.method === 'log.entryAdded' && message.params.level === 'error') errors.push(message.params.text);
  const pending = requests.get(message.id);
  if (!pending) return;
  requests.delete(message.id);
  clearTimeout(pending.timer);
  if (message.type === 'success') pending.resolve(message.result);
  else pending.reject(new Error(`${pending.method}: ${message.error} ${message.message}`));
});
ws.addEventListener('close', () => {
  for (const p of requests.values()) { clearTimeout(p.timer); p.reject(Error('BiDi connection closed')); }
  requests.clear();
});
function send(method, params = {}) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { requests.delete(id); reject(Error(`BiDi timeout: ${method}`)); }, 30_000);
    requests.set(id, { method, resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
const call = (method, params = {}) => send(method, { context, ...params });
const helpers = `
 const el = selector => document.querySelector(selector);
 const click = selector => { const target=el(selector); if(!target) throw Error('Missing '+selector);target.click(); };
 const focus = id => { if(!el('#directory').open) click('#room-menu'); click('#list [data-object='+id+']'); };
 const wait = async (predicate, label) => {
   for (let i=0; i<360; i++) { const value=predicate(); if(value)return value; await new Promise(r=>setTimeout(r,25)); }
   throw Error(label+' · '+el('#caption')?.textContent+' · '+el('#background-quality-status')?.textContent);
 };
 const ready = () => wait(()=>el('#app')?.dataset.ready==='true','Portfolio ready');
 const fit = () => {const r=el('#room').getBoundingClientRect();return [r.width,r.height];};
 const back = async () => {click('#home'); await wait(()=>el('#caption').textContent.startsWith('Choose'),'Back to room');};
 const paint = () => new Promise(resolve=> requestAnimationFrame(()=> requestAnimationFrame(resolve)));
`;
async function page(body) {
  const r = await send('script.evaluate', { target: { context }, awaitPromise: true,
    expression: `(async()=>JSON.stringify(await (async()=>{${helpers}\n${body}})()))()` });
  if (r.type !== 'success') throw Error(r.exceptionDetails?.text ?? JSON.stringify(r));
  return r.result.value ? JSON.parse(r.result.value) : undefined;
}
async function viewport(width, height, dpr = 1) {
  await call('browsingContext.setViewport', { viewport: { width, height }, devicePixelRatio: dpr });
}
async function open(search = '') {
  const url = new URL(base);
  for (const p of new URLSearchParams(search)) url.searchParams.set(...p);
  return call('browsingContext.navigate', { url: url.href, wait: 'complete' });
}
async function press(key) {
  return call('input.performActions', { actions: [{ type: 'key', id: 'keyboard', actions: [
    { type: 'keyDown', value: key }, { type: 'keyUp', value: key },
  ] }] });
}
async function tap(x, y) {
  return call('input.performActions', { actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' },
    actions: [{ type: 'pointerMove', x, y, duration: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
}

try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Firefox endpoint unavailable')), 10_000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(Error('WebSocket error')); }, { once: true });
  });
  await send('session.new', { capabilities: { alwaysMatch: {} } });
  session = true;
  await send('session.subscribe', { events: ['log.entryAdded'] });
  context = (await send('browsingContext.getTree')).contexts[0].context;
  await send('script.addPreloadScript', { functionDeclaration: `() => {
    const query = new URLSearchParams(location.search);
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const path = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
      if (query.has('test-fail-glb') && path.endsWith('.glb')) return new Response('fixture failure', { status: 503 });
      if (query.has('test-fail-ultra') && /day_6k\\.webp$/.test(path)) return new Response('fixture failure', { status: 503 });
      if (query.has('test-fail-initial') && /night_6k\\.webp$/.test(path)) return new Response('fixture failure', { status: 503 });
      if (query.has('test-delay-glb') && path.endsWith('.glb')) await new Promise(r=>setTimeout(r,1100));
      return nativeFetch(input, options);
    };
    if (query.has('test-cap-gpu')) {
      const get = WebGL2RenderingContext.prototype.getParameter;
      WebGL2RenderingContext.prototype.getParameter = function(p) {return p===this.MAX_TEXTURE_SIZE ? 4096 : get.call(this,p);};
    }
    window.__testPaint = {};
    new MutationObserver(()=> {
      const data=document.querySelector('#app')?.dataset;
      if(data?.background==='ready') window.__testPaint.background ??= performance.now();
      if(data?.ready==='true') window.__testPaint.ready ??= performance.now();
    }).observe(document, {subtree:true, attributes:true, attributeFilter:['data-background','data-ready']});
  }` });
  await viewport(1920, 1080);
  // Start with a known preference; fresh Auto is exercised after the interaction run.
  await open('debug');
  await call('browsingContext.activate');
  const baseline = await page(`await ready(); await wait(()=>el('#background-quality-status').value.startsWith('Active'),'Quality');
    const room=window.__projectionRoom;
    const gl=el('#room').getContext('webgl2'),info=gl.getExtension('WEBGL_debug_renderer_info');
    return {times:window.__testPaint, tier:el('#background-quality-status').value, stats:room?.stats,
      driver:info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),
      gpuMaxTexture:gl.getParameter(gl.MAX_TEXTURE_SIZE), estimate:room?.backgroundBytesEstimate};`);
  console.log('Unthrottled local startup and render submission sample',baseline);
  await page(`localStorage.setItem('bunker:projection-quality','low');localStorage.setItem('attic:audio-muted','0');`);
  await open('debug&test-delay-glb');
  const first = await page(`await ready(); await wait(()=>performance.getEntriesByType('resource').some(r=>r.name.includes('day_2k.webp')),'Day prefetched');
    return { renderer:el('#app').dataset.renderer, canvas:document.querySelectorAll('canvas').length, fit:fit(), times:window.__testPaint,
      assets:performance.getEntriesByType('resource').map(r=>({path:new URL(r.name).pathname, size:r.encodedBodySize, transferred:r.transferSize, start:r.startTime}))
      .filter(r=>r.path.includes('/projection/')),
      legacy:performance.getEntriesByType('resource').some(r=>/\\/(models|baked|stream|lightmaps|detail|draco|basis)\\//.test(new URL(r.name).pathname)) };`);
  assert.equal(first.renderer, 'projection');
  assert.equal(first.canvas, 1);
  assert.equal(first.legacy, false);
  assert.ok(first.times.background < first.times.ready - 100, JSON.stringify(first.times));
  assert.deepEqual(first.assets.map(a=>a.path.split('/').at(-1)).sort(), ['camera.json','day_2k.webp','interactive.optimized.glb','night_2k.webp']);
  console.log('First background and interactive readiness (local, delayed GLB fixture):', first);
  const placements = await page(`await paint();
    const marker = id => el('#markers [data-object='+id+']');
    const frame = el('#room').getBoundingClientRect();
    const clock = marker('wall_clock');
    const tip = clock.querySelector('.marker-tip').getBoundingClientRect();
    const clockInside = !clock.hidden && tip.top >= frame.top && tip.bottom <= frame.bottom;
    const lamp = marker('desk_lamp');
    const lampDot = (lamp.getBoundingClientRect().top + lamp.offsetHeight / 2 - frame.top) / frame.height;
    const lampLabel = lamp.querySelector('.marker-tip').textContent;
    const room = window.__projectionRoom;
    if (!room) return {clockInside, lampDot, lampLabel};
    const wall = room.overlayScene.getObjectByName('front_wall-ink');
    const ink = wall.material.uniforms.paintRect.value;
    const camera = room.cameras.get('CAM_home');
    const center = camera.position.clone().fromBufferAttribute(wall.geometry.getAttribute('position'),0).applyMatrix4(wall.matrixWorld);
    center.setX(ink.x).setY(-ink.y).project(camera);
    return {clockInside, lampDot, lampLabel, stencilCenter: [center.x,center.y]};`);
  assert.equal(placements.clockInside, true, 'The clock tooltip must fit inside the home frame');
  assert.ok(placements.lampDot > .35 && placements.lampDot < .37, 'Lamp marker should lift by 35% of the projected lamp height');
  assert.equal(placements.lampLabel, 'Light Mode');
  if (placements.stencilCenter) assert.ok(Math.hypot(placements.stencilCenter[0], placements.stencilCenter[1] - 1 / 3) < 1e-5,
    'Wall text must sit a third of the way down CAM_home');

  await call('browsingContext.activate');
  assert.equal(await page(`el('#room-menu').focus();return document.activeElement.id;`),'room-menu');
  await press('\uE004');
  assert.notEqual(await page(`return document.activeElement.id;`),'room-menu');
  // Report what was tested: some isolated Xvfb/BiDi sessions send key events while the
  // document lacks OS focus and Firefox suppresses the native button activation.
  const nativeFocus = await page(`return document.hasFocus();`);
  async function activate(selector) {
    assert.equal(await page(`const target=el(${JSON.stringify(selector)});target.focus();return document.activeElement===target;`),true);
    if (nativeFocus) await press('\uE006');
    else await page(`click(${JSON.stringify(selector)});`);
  }
  if (!nativeFocus) console.log('Firefox document lacks OS focus: exercised trusted Tab and programmatic activation of focused controls.');
  await activate('#room-menu');
  await page(`await wait(()=>el('#directory').open,'Keyboard menu');`);
  await activate('#list [data-object=clipboard]');
  await page(`await wait(()=>!el('#read-note').hidden,'Clipboard focus');`);
  await activate('#read-note');
  await page(`await wait(()=>el('#note').open&&el('#resume-transcript h3')?.textContent.includes('Naif'),'Résumé content');`);
  await page(`await wait(()=>el('#resume-page').complete&&el('#resume-page').naturalWidth>0,'Résumé page render');
    await wait(()=>el('#resume-sheet').querySelectorAll('.sheet-link').length===4,'Résumé PDF links');`);
  // The PDF page itself is US Letter at 100% (816 × 1056); the folder grows around it.
  const sheet = () => page(`await paint();
    const dialog=el('#note'), panel=el('#dossier-resume'), rect=dialog.getBoundingClientRect(), paper=el('#resume-sheet').getBoundingClientRect();
    const p=panel.getBoundingClientRect();
    return { size:[rect.width,rect.height], paper:[paper.width,paper.height],
      centered:Math.abs((paper.left-p.left)-(p.right-paper.right))<=1,
      fitsViewport:rect.left>=0&&rect.top>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight,
      overflowY:panel.scrollHeight-panel.clientHeight, overflowX:panel.scrollWidth-panel.clientWidth };`);
  const desktopSheet = await sheet();
  assert.deepEqual(desktopSheet.paper,[816,1056], JSON.stringify(desktopSheet));
  assert.ok(desktopSheet.size[0] > 816 && desktopSheet.size[1] >= 1056 - 16 && desktopSheet.centered &&
    desktopSheet.fitsViewport && desktopSheet.overflowX === 0, JSON.stringify(desktopSheet));
  await viewport(1366,768);
  const laptopSheet = await sheet();
  assert.equal(laptopSheet.size[1], 752);
  assert.deepEqual(laptopSheet.paper,[816,1056], JSON.stringify(laptopSheet));
  assert.ok(laptopSheet.fitsViewport && laptopSheet.centered && laptopSheet.overflowX === 0 && laptopSheet.overflowY > 0, JSON.stringify(laptopSheet));
  await viewport(390,844,3);
  const mobileSheet = await sheet();
  assert.deepEqual(mobileSheet.size,[374,828]);
  assert.ok(Math.abs(mobileSheet.paper[0] / mobileSheet.paper[1] - 8.5 / 11) < .005, JSON.stringify(mobileSheet));
  assert.ok(mobileSheet.fitsViewport && mobileSheet.overflowX === 0, JSON.stringify(mobileSheet));
  await page(`click('#resume-text');if(el('#resume-transcript').hidden||!el('#resume-sheet').hidden)throw Error('Text version');
    click('#resume-text');if(!el('#resume-transcript').hidden||el('#resume-sheet').hidden)throw Error('Page version');`);
  await viewport(1920,1080);
  await page(`const tab=el('#previous-page');tab.focus();tab.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
    if(el('#dossier-report').hidden || !el('#dossier-resume').hidden || el('#next-page').getAttribute('aria-selected')!=='true' ||
      el('#next-page').textContent.trim()!=='About me' || document.activeElement!==el('#next-page'))throw Error('About me tab');
    await wait(()=>el('#report-transcript').textContent.includes('a penchant for telling stories'),'Updated About me');
    click('#previous-page');if(el('#dossier-resume').hidden)throw Error('Résumé tab');`);
  if (nativeFocus) await press('\uE00C');
  else await page(`click('#note [data-close]');`);
  await page(`await wait(()=>!el('#note').open,'Dossier close');`);
  if (nativeFocus) await press('\uE00C');
  else await page(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));`);
  await page(`await wait(()=>el('#caption').textContent.startsWith('Choose'),'Escape back');`);
  await page(`focus('computer_screen'); await wait(()=>el('#caption').textContent==='My portfolio','Terminal');
    if (window.__projectionRoom?.motion.destination && window.__projectionRoom.motion.destination!=='CAM_terminal') throw Error('terminal camera');
    const url='https://naiflohani.com/Portfolio/';
    if(el('#display').hidden||el('#display iframe')?.src!==url||el('#scene-destination').hidden||el('#scene-destination').href!==url)throw Error('Portfolio screen and new-tab link');
    const glass=el('#display .crt-glass'), glassBox=glass?.getBoundingClientRect(), screenBox=el('#display').getBoundingClientRect();
    if(!glass||getComputedStyle(glass).pointerEvents!=='none'||Math.abs(glassBox.width-screenBox.width)>1||Math.abs(glassBox.height-screenBox.height)>1)throw Error('CRT overlay over the portfolio screen');
    const terminalTip=el('#markers [data-object=computer_screen] .marker-tip');
    if(terminalTip.textContent!=='My portfolio'||getComputedStyle(terminalTip).display==='none'||terminalTip.parentElement.hidden)throw Error('Computer close-up tooltip');`);
  await viewport(390,844,3);
  await page(`await wait(()=>el('#caption').textContent.startsWith('Choose')&&el('#display').hidden&&
    !el('#display iframe[src]')&&!el('.portfolio-direct-link').hidden,'Resize closed the desktop CRT');`);
  await viewport(1920,1080);
  await page(`await wait(()=>el('.portfolio-direct-link').hidden,'Desktop controls');
    const originalOpen=window.open, launches=[];window.open=(...args)=>{launches.push(args);return null;};
    focus('wall_clock');
    const destination=el('#scene-destination'), prayer='https://naiflohani.com/wallprayer';
    await wait(()=>!destination.hidden&&destination.textContent==='Open prayer times','Clock');
    if(destination.href!==prayer || launches.length)throw Error('Salah app link');
    click('#markers [data-object=wall_clock]');
    if(launches.pop()?.[0]!==prayer)throw Error('Second selection of clock did not open Salah app');
    await back(); focus('calendar');
    if(launches.length) throw Error('First calendar selection opened the scheduler');
    await wait(()=>!el('#scene-destination').hidden&&el('#scene-destination').textContent==='Open scheduler','Calendar view ready');
    if(launches.length) throw Error('Calendar arrival opened the scheduler automatically');
    const calendarTip=el('#markers [data-object=calendar] .marker-tip');
    if(calendarTip.parentElement.hidden||getComputedStyle(calendarTip).display==='none')throw Error('Calendar close-up tooltip');
    const room=window.__projectionRoom;
    if(room) {
      const highlight=room.overlayScene.getObjectByName('NAV_calendar-hover');
      const glints=room.contentScene.getObjectByName('projection-shimmer');
      const names=()=>glints.children.filter(g=>g.visible).map(g=>g.name).join(',');
      calendarTip.parentElement.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));
      await wait(()=>!highlight.visible,'Selected wash faded even under pointer');
      await wait(()=>names()==='NAV_calendar-shimmer','First close-up glint');
      await wait(()=>!names(),'First glint ended');
      await wait(()=>names()==='NAV_calendar-shimmer','Selected object glinted again');
    }
    const motion=room?.motion;
    if(motion&&(motion.moving||motion.destination!=='CAM_calendar_dossier')) throw Error('Calendar did not settle at its camera');
    const canvas=el('#room'),r=canvas.getBoundingClientRect();
    for(const event of ['pointerdown','pointerup']) canvas.dispatchEvent(new PointerEvent(event,{isPrimary:true,pointerId:1,button:0,
      clientX:r.left+r.width*.55,clientY:r.top+r.height*.495}));
    if(launches.length!==1||launches[0][0]!==el('#scene-destination').href||!launches[0][0].includes('naiflohani.com/scheduler'))
      throw Error('Second click on calendar did not open the scheduler');
    await back();
    focus('mail'); await wait(()=>el('#caption').textContent.startsWith('Mail ·'),'Mail camera');
    if (el('#letter').open) throw Error('First activation opened the letter');
    focus('mail'); await wait(()=>el('#letter').open,'Mail dialog');
    if (![...el('#letter-form').elements].some(x=>x.name==='email') || el('#letter-form').checkValidity()) throw Error('mail validation');
    click('#letter [data-close]'); await back(); window.open=originalOpen;`);
  await page(`click('#legend'); if(el('#legend').getAttribute('aria-pressed')!=='false')throw Error('legend off'); click('#legend');
    click('#room-menu'); const volume=el('#volume');volume.value='0.45';volume.dispatchEvent(new Event('input'));click('#directory [data-close]');
    if(localStorage.getItem('attic:audio-volume')!=='0.45')throw Error('volume persistence');
    const initiallyOn=el('#list [data-object=radio]').getAttribute('aria-pressed')==='true';
    focus('radio'); await wait(()=>localStorage.getItem('attic:audio-muted')===(initiallyOn?'1':'0'),'radio first toggle');
    focus('radio'); await wait(()=>localStorage.getItem('attic:audio-muted')===(initiallyOn?'0':'1'),'radio second toggle');
    focus('desk_lamp'); await wait(()=>document.documentElement.classList.contains('day'),'Day');
    focus('desk_lamp'); await wait(()=>!document.documentElement.classList.contains('day'),'Night');
    el('#credits-pull').focus();`);
  await activate('#credits-pull');
  await page(`await wait(()=>el('#credits-pull').getAttribute('aria-expanded')==='true'&&el('#scene-shell').inert,'Credits');`);
  if (nativeFocus) await press('\uE00C');
  else await page(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}));`);
  await page(`await wait(()=>!el('#scene-shell').inert,'Credits close');`);
  console.log('Keyboard, room menu, dossier, terminal, clock, scheduler, mail validation, audio preferences, lighting, and credits passed.');

  if (await page(`return !!window.__projectionRoom;`)) {
    // Isolate receiver diffs from the room's idle glints.
    await page(`window.__shimmer.setPaused(true);`);
    async function pixels() {
      const element = await send('script.evaluate', { expression: 'document.querySelector("#room")', target: { context }, awaitPromise: false });
      const { data } = await call('browsingContext.captureScreenshot', { clip: { type: 'element', element: { sharedId: element.result.sharedId } } });
      return sharp(Buffer.from(data, 'base64')).toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });
    }
    for (const [sceneName, camera] of [['terminal', 'CAM_terminal'], ['radio', 'CAM_mail'], ['dossier', 'CAM_calendar_dossier']]) {
      const group = `room.contentScene.getObjectByName('projection-${sceneName}')`;
      const bounds = await page(`const room=window.__projectionRoom;const object=${group}.children[0];
        room.clockOverride={hours:10,minutes:8,seconds:37}; room.setContent();room.lighting.setAmount(1);room.navigate('${camera}');
        await wait(()=>!room.motion.moving,'Screen check camera'); await paint();
        const cam=room.motion.camera;const attr=object.geometry.getAttribute('position');const rect=[Infinity,Infinity,-Infinity,-Infinity];
        for(let i=0;i<attr.count;i++) {const p=cam.position.clone().fromBufferAttribute(attr,i).applyMatrix4(object.matrixWorld).project(cam);
          const x=(p.x+1)*.5*room.width,y=(1-p.y)*.5*room.height;
          rect[0]=Math.min(rect[0],x);rect[1]=Math.min(rect[1],y);rect[2]=Math.max(rect[2],x);rect[3]=Math.max(rect[3],y);}
        return rect;`);
      for (const amount of [1, 0]) {
        const visible = val => page(`const room=window.__projectionRoom;room.lighting.setAmount(${amount}); ${group}.visible=${val};room.invalidate();await paint();`);
        await visible(false);
        const baseline = await pixels();
        await visible(true);
        const actual = await pixels();
        assert.deepEqual(actual.info, baseline.info);
        let inside=0,outside=0;
        const {width,height,channels}=actual.info;
        assert.deepEqual([width,height,channels],[1920,1080,3]);
        for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
          const i=(y*width+x)*3;
          if(Math.max(Math.abs(actual.data[i]-baseline.data[i]),Math.abs(actual.data[i+1]-baseline.data[i+1]),
            Math.abs(actual.data[i+2]-baseline.data[i+2]))<=7)continue;
          if(x>=bounds[0]-2&&x<=bounds[2]+2&&y>=bounds[1]-2&&y<=bounds[3]+2)inside++;
          else outside++;
        }
        console.log(`${sceneName} ${amount ? 'day' : 'night'}: ${inside} changed receiver pixels, ${outside} elsewhere`);
        assert.ok(inside>20 && outside===0, `${sceneName} compositing must be present and stay on the receiver`);
      }
    }
    await page(`window.__projectionRoom.navigate('CAM_home');await wait(()=>!window.__projectionRoom.motion.moving,'Return home');window.__shimmer.setPaused(false);`);
  }

  for (const [width,height,dpr] of [[1920,1080,1],[2560,1440,1],[2560,1600,1],[3440,1440,1],[844,390,2],[320,568,2],[390,844,3]]) {
    await viewport(width,height,dpr);
    const result = await page(`await paint(); await paint();
      const size=fit(); const v=[innerWidth,innerHeight];const menu=el('#room-menu').getBoundingClientRect();
      return {size, v, dpr:devicePixelRatio, menu:menu.width>0&&menu.right<=innerWidth+1};`);
    assert.ok(Math.abs(result.size[0]/result.size[1]-16/9)<.004, JSON.stringify(result));
    assert.ok(result.size[0]<=result.v[0]+1&&result.size[1]<=result.v[1]+1&&result.menu);
    assert.equal(result.dpr,dpr);
    console.log(`${width}×${height} @${dpr} DPR`, result.size);
  }
  const layout = await page(`const rect = selector => el(selector).getBoundingClientRect();
    const scene=rect('#room'), header=rect('#scene-shell > header'), footer=rect('#scene-shell > footer');
    const panel=rect('.portfolio-console'), keys=[...document.querySelectorAll('.portfolio-console button')];
    const link=el('.portfolio-direct-link');
    // Portrait phones: scene on top, then nameplate, readout and the control panel keys.
    return { separated:scene.top<=1&&scene.bottom<=header.top&&header.bottom<=footer.top&&footer.bottom<=panel.top&&
        panel.bottom<=rect('#credits-pull').top,
      keys:keys.length===7&&keys.every(k=>k.getBoundingClientRect().height>=44),
      link:!link.hidden&&link.target==='_blank'&&link.href==='https://naiflohani.com/Portfolio/',
      controls:[rect('#room-menu').width,rect('#legend').height,rect('.portfolio-direct-link').height] };`);
  assert.ok(layout.separated && layout.keys && layout.link && layout.controls.every(size => size >= 44), JSON.stringify(layout));
  // A panel key takes the same path as the scene: camera first, then the action.
  await tap(...await page(`const p=el('.portfolio-console [data-object=mail]').getBoundingClientRect();return [Math.round(p.x+p.width/2),Math.round(p.y+p.height/2)];`));
  const keyed = await page(`await wait(()=>el('#caption').textContent.startsWith('Mail ·'),'Mail camera');
    if (el('#letter').open) throw Error('First activation opened the letter');
    click('.portfolio-console [data-object=mail]');
    await wait(()=>el('#letter').open,'Letter from panel key');
    const r={camera:window.__projectionRoom.motion.destination,lit:el('.portfolio-console [data-object=mail]').classList.contains('active')};
    el('#letter').close(); click('#home'); await wait(()=>!window.__projectionRoom.motion.moving&&el('#caption').textContent.startsWith('Choose'),'Back to room');
    return r;`);
  assert.deepEqual(keyed, {camera:'CAM_mail',lit:true});
  const screenPoint = await page(`const canvas=el('#room'), r=canvas.getBoundingClientRect();
    const room=window.__projectionRoom, marker=el('#markers [data-object=computer_screen]').getBoundingClientRect();
    const point={x:0,y:0};
    // Find visible screen pixels reached by the canvas, rather than by a marker over it.
    const cx=Math.round(marker.left+marker.width/2), cy=Math.round(marker.top+marker.height/2);
    for(let dy=-32;dy<=32;dy+=2) for(let dx=-32;dx<=32;dx+=2) {
      const x=cx+dx,y=cy+dy;
      if(document.elementFromPoint(x,y)!==canvas) continue;
      point.x=2*(x-r.left)/r.width-1;
      point.y=1-2*(y-r.top)/r.height;
      if(room.pick(point)==='NAV_computer_screen') return [x,y];
    }
    throw Error('No tappable canvas pixels on the monitor');`);
  const tabsBefore = (await send('browsingContext.getTree')).contexts.map(tab => tab.context);
  await page(`const open=window.open.bind(window);window.__portfolioLaunches=[];
    window.open=(url,target,features)=>{
      window.__portfolioLaunches.push({url,target,features,active:navigator.userActivation.isActive});
      return open('about:blank#portfolio-tap',target,features);
    };`);
  await tap(...screenPoint);
  // Phones travel to the terminal first, then open the portfolio in a new tab instead of the CRT.
  const arrived = await page(`await wait(()=>window.__portfolioLaunches.length,'Portfolio launch after camera move');
    return {camera:window.__projectionRoom.motion.destination, moving:window.__projectionRoom.motion.moving,
      focus:el('#app').dataset.focus, iframe:!!el('#display iframe[src]')};`);
  assert.deepEqual(arrived, {camera:'CAM_terminal',moving:false,focus:'computer_screen',iframe:false});
  const tab = (await send('browsingContext.getTree')).contexts.find(item => !tabsBefore.includes(item.context));
  assert.ok(tab, 'A trusted monitor tap must create a real browser tab after the camera move');
  await send('browsingContext.close', { context: tab.context });
  await call('browsingContext.activate');
  const launched = {url:'https://naiflohani.com/Portfolio/',target:'_blank',features:'noopener,noreferrer',active:true};
  assert.deepEqual(await page(`return window.__portfolioLaunches;`), [launched]);
  await page(`const launches=window.__portfolioLaunches;window.open=(url,target)=>launches.push({url,target});
    click('#home'); await wait(()=>!window.__projectionRoom.motion.moving&&el('#caption').textContent.startsWith('Choose'),'Back to room');`);
  const center = (selector) => page(`const p=el(${JSON.stringify(selector)}).getBoundingClientRect();return [Math.round(p.x+p.width/2),Math.round(p.y+p.height/2)];`);
  await tap(...await center('#room-menu'));
  await page(`await wait(()=>el('#directory').open,'Touch menu'); await Promise.all(el('#directory').getAnimations().map(a=>a.finished));`);
  await tap(...await center('#list [data-object=computer_screen]'));
  const mobile = await page(`await wait(()=>window.__portfolioLaunches.length>1,'Menu launch after camera move');
    return {launch:window.__portfolioLaunches.slice(1),menu:el('#directory').open,
    camera:window.__projectionRoom.motion.destination, iframe:!!el('#display iframe[src]'), focus:el('#app').dataset.focus};`);
  assert.deepEqual(mobile, {launch:[{url:launched.url,target:'_blank'}],menu:false,camera:'CAM_terminal',iframe:false,focus:'computer_screen'});
  // Compact labels sit on their objects (no dot or leader line) and stay inside the frame.
  const labels = await page(`click('#home'); await wait(()=>!window.__projectionRoom.motion.moving&&el('#caption').textContent.startsWith('Choose'),'Back to room');
    await paint(); const stage=el('#room').getBoundingClientRect();
    return [...document.querySelectorAll('#markers .marker:not([hidden])')].map(m=>{
      const b=m.getBoundingClientRect(), t=m.querySelector('.marker-tip').getBoundingClientRect();
      return {id:m.dataset.object, dot:getComputedStyle(m,'::before').display, line:getComputedStyle(m.querySelector('.marker-tip'),'::after').display,
        onAnchor:t.top<=b.top+b.height/2&&t.bottom>=b.top+b.height/2, inside:t.left>=stage.left-1&&t.right<=stage.right+1};
    });`);
  assert.ok(labels.length && labels.every(l => l.dot==='none'&&l.line==='none'&&l.onAnchor&&l.inside), JSON.stringify(labels));
  console.log('Portrait controls fit; monitor tap and menu entry moved to the terminal, then opened a new tab without the CRT; labels sit on objects; panel keys move the camera first.');

  // Fresh desktop Auto; test upgrades/retained pair without changing the visible blend.
  await viewport(1920,1080,1);
  await page(`localStorage.removeItem('bunker:projection-quality');`);
  await open('debug&test-fail-initial&test-fail-ultra');
  const startup = await page(`await ready(); return {value:el('#background-quality-status').value, stats:window.__projectionRoom?.stats,
    first:window.__testPaint, mode:el('#background-quality').value};`);
  assert.equal(startup.mode,'auto');
  assert.match(startup.value,/4K/);
  console.log('Adaptive startup with intentional failure', startup);
  const recovery = await page(`
    const select=el('#background-quality'),status=el('#background-quality-status');
    const set=value=>{select.value=value;select.dispatchEvent(new Event('change'));};
    const room=window.__projectionRoom;
    let released=0;if(room)for(const t of [room.images.dayImage.value, room.images.nightImage.value]) t.addEventListener('dispose',()=>released++);
    set('ultra');await wait(()=>status.value.includes('keeping 4K'),'Failed replacement retained active 4K');
    const afterFailure=released;
    set('low');await wait(()=>status.value==='Active: 2K','Low replacement');
    const afterSuccess=released;
    set('ultra');set('high');set('low');await wait(()=>status.value==='Active: 2K','Interrupted replacement');
    return {afterFailure,afterSuccess, withStats:!!room};`);
  assert.equal(recovery.afterFailure,0);
  if (recovery.withStats) assert.equal(recovery.afterSuccess,2);
  await page(`localStorage.setItem('bunker:projection-quality','ultra');`);
  await open('debug&test-cap-gpu');
  const capped = await page(`await ready(); await wait(()=>el('#background-quality-status').value==='Active: 4K','GPU texture cap');
    return performance.getEntriesByType('resource').filter(r=>/_[246]k\\.webp/.test(r.name)).map(r=>new URL(r.name).pathname);`);
  assert.ok(capped.every(name=>!name.includes('6k')));
  await page(`const context=el('#room').getContext('webgl2');const ext=context.getExtension('WEBGL_lose_context');
    if(ext){ext.loseContext();await wait(()=>el('#app').dataset.ready==='fallback','Loss fallback');ext.restoreContext();await ready();}
    localStorage.setItem('bunker:projection-quality','low');`);
  await open('test-fail-glb');
  assert.equal(await page(`await wait(()=>el('#app').dataset.ready==='fallback','Broken GLB fallback');
    focus('clipboard');
    // Over a real network (e.g. the deployed site) the dossier fetch may still be in flight here.
    return Boolean(await wait(()=>el('#note').open&&(el('#resume-transcript').textContent.includes('Naif')||
      el('#resume-transcript a[href*="naiflohani.com/Portfolio"]')),'Dossier fallback content'));`),true);
  console.log('Failed loads, cancelled quality changes, texture disposal, GPU cap, and accessible fallback passed.');
  assert.deepEqual(errors,[]);
} finally {
  if (session) await send('session.end').catch(() => {});
  ws.close();
}