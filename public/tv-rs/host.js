// The thin browser side of Lilin's Rust TV app (tv/rust). Everything you see, every screen, the remote-control
// navigation, the API calls and the player logic live in Rust (lilin_tv.wasm) and are drawn with WebGL in one
// canvas: no DOM per card, no CSS layout, no style recalculation, which is what made the old app slow on the TV.
// This file only hands the TV's own services to Rust: WebGL, fetch, timers, localStorage, text rasterising,
// image decoding (createImageBitmap, off the main thread) and AVPlay.
// Written for the TV's browser engine (Samsung 2020 = Chrome 69): no optional chaining or nullish coalescing, WebAssembly 1.0 only.
(function (root) {
  'use strict';

  var W = 1920, H = 1080;
  var ATLAS = 2048, ATLAS_PAGES = 2;
  var FLOATS = 13; // per vertex, see gfx.rs

  // Lilin closed (maintenance.js --closed): before anything else starts, the TV shows the Lilin header and the
  // owner's note in the TV's language, nothing else. Checked again every minute; once the server answers
  // normally, the app starts as usual. Unreachable or any other answer: the app starts as before.
  var LOGO = '<svg width="72" height="72" viewBox="0 0 1024 1024"><path fill="currentColor" opacity=".18" d="M160 0H1024V864L864 1024H0V160Z"/><path fill="#EFE8E1" d="M168 176H292V788H168Z M128 176H332V206H128Z M291 758L418 758L488 648L488 788L291 788Z M488 176H518V788H488Z M488 176L632 176L848 852L704 852Z M818 176H848V852H818Z M788 176H878V206H788Z M458 176H498V206H458Z"/><rect x="128" y="836" width="300" height="52" fill="#FB2C16"/><rect x="452" y="836" width="52" height="52" fill="#FB2C16"/></svg>';
  // With the TV's own session (an account still let in while closed) the server answers 200 and the app starts.
  function closedHealth(server) {
    var headers = {}, tok = null;
    try { tok = root.localStorage.getItem('lilin:tv-session'); } catch (e) { /* blocked */ }
    if (tok && tok !== 'home') headers['X-Lilin-Session'] = tok;
    return fetch(server + '/api/health', { credentials: 'omit', cache: 'no-store', headers: headers }).then(function (r) {
      if (r.ok) return 'open';
      if (r.status !== 503) return null;
      return r.json().then(function (d) { return d && d.status === 'maintenance' && d.kind === 'closed' ? d : null; }, function () { return null; });
    }, function () { return null; });
  }
  function closedScreen(server, lang, info) {
    var app = document.getElementById('app');
    if (app) app.innerHTML = '';
    var box = document.getElementById('lilin-tv-closed');
    if (!box) {
      try {
        var css = document.createElement('style');
        css.textContent = '@font-face{font-family:"Bricolage Grotesque";font-weight:200 800;src:url("' + server + '/fonts/bricolage-grotesque-latin.woff2") format("woff2")}';
        document.head.appendChild(css);
      } catch (e) { /* system font then */ }
      box = document.createElement('div');
      box.id = 'lilin-tv-closed';
      box.style.cssText = 'position:absolute;left:0;top:0;width:1920px;height:1080px;z-index:9;display:flex;align-items:center;'
        + 'justify-content:center;background:#140A14;color:#EFE8E1;font-family:"Bricolage Grotesque",sans-serif';
      box.innerHTML = '<div style="width:1100px"><div style="display:flex;align-items:center;margin-bottom:64px">'
        + '<span style="display:block;width:72px;height:72px;margin-right:26px;color:#B8AAB2">' + LOGO + '</span>'
        + '<span style="font-weight:750;font-size:44px;letter-spacing:.02em">Lilin</span></div>'
        + '<p id="lilin-tv-closed-note" style="margin:0;font-size:40px;line-height:1.5;font-weight:400"></p>'
        // Accounts still let in (owners-only.json "allow") sign the TV in from here: OK opens the app's sign-in code.
        + '<div id="lilin-tv-closed-signin" style="display:inline-block;margin-top:72px;padding:20px 44px;border-radius:999px;'
        + 'background:#EFE8E1;color:#140A14;font-size:32px;font-weight:650;box-shadow:0 0 0 6px rgba(239,232,225,.28)"></div>'
        + '<p id="lilin-tv-closed-hint" style="margin:22px 0 0;font-size:24px;color:#B8AAB2"></p></div>';
      document.body.appendChild(box);
    }
    var note = lang === 'sv' ? (info.note_sv || info.note) : (info.note || info.note_sv);
    document.getElementById('lilin-tv-closed-note').textContent = String(note || '');
    document.getElementById('lilin-tv-closed-signin').textContent = lang === 'sv' ? 'Logga in' : 'Sign in';
    document.getElementById('lilin-tv-closed-hint').textContent = lang === 'sv' ? 'Tryck OK på fjärrkontrollen' : 'Press OK on the remote';
  }
  // Back on the remote (Samsung and the Android shell: 10009), or Backspace/Escape on a keyboard.
  function isBack(code) { return code === 10009 || code === 8 || code === 27; }
  function quitApp() { try { tizen.application.getCurrentApplication().exit(); } catch (e) { /* a desktop browser */ } }
  function start(opts) {
    var server = String(opts.server || '').replace(/\/+$/, '');
    var lang = opts.lang || 'sv';
    closedHealth(server).then(function (state) {
      if (!state || state === 'open') return startApp(opts);
      closedScreen(server, lang, state);
      var gone = false, poll = null;
      function leave() {
        if (gone) return;
        gone = true;
        clearInterval(poll);
        document.removeEventListener('keydown', onKey, true);
        var box = document.getElementById('lilin-tv-closed');
        if (box && box.parentNode) box.parentNode.removeChild(box);
        startApp(opts);
      }
      // OK (Enter, or Select on an Android remote) or a click: into the app, which shows its sign-in code when this
      // TV isn't signed in. Back leaves the app (nothing else on this screen to go back to).
      function onKey(e) {
        if (isBack(e.keyCode)) { e.preventDefault(); e.stopPropagation(); quitApp(); return; }
        if (e.keyCode !== 13 && e.keyCode !== 23) return;
        e.preventDefault(); e.stopPropagation();
        leave();
      }
      document.addEventListener('keydown', onKey, true);
      var btn = document.getElementById('lilin-tv-closed-signin');
      if (btn) btn.onclick = leave;
      poll = setInterval(function () {
        closedHealth(server).then(function (now) {
          if (!now || gone) return; // unreachable for a moment: keep the note up
          if (now !== 'open') { closedScreen(server, lang, now); return; }
          leave();
        });
      }, 60000);
    });
  }

  function startApp(opts) {
    var server = String(opts.server || '').replace(/\/+$/, '');
    // There's no other TV app to fall back on (the JavaScript one is gone): when this one stops, it tells the
    // server why (logged as "[client] … tv-app failed: …"), says so on screen and hands back to the shell, whose
    // onFail starts this app again (older shells try the JavaScript app, find it gone, and retry the same way).
    var crashes = 0;
    try { crashes = Number(root.sessionStorage.getItem('lilin:tv-crashes')) || 0; } catch (e) { /* blocked */ }
    var old = document.getElementById('lilin-tv-stopped');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    function fail(why) {
      try {
        var headers = { 'Content-Type': 'application/json' }, tok = null;
        try { tok = root.localStorage.getItem('lilin:tv-session'); } catch (e) { /* blocked */ }
        if (tok && tok !== 'home') headers['X-Lilin-Session'] = tok;
        fetch(server + '/api/client/report', { method: 'POST', headers: headers, credentials: 'omit',
          body: JSON.stringify({ kind: 'tv-app', detail: String(why) }) }).catch(function () { /* offline */ });
      } catch (e) { /* no fetch */ }
      try { root.sessionStorage.setItem('lilin:tv-crashes', String(crashes + 1)); } catch (e) { /* blocked */ }
      var box = document.createElement('div');
      box.id = 'lilin-tv-stopped';
      box.style.cssText = 'position:absolute;left:0;top:0;width:1920px;height:1080px;z-index:9;display:flex;'
        + 'align-items:center;justify-content:center;background:#0b0b0d;color:#e9e4da;font:500 40px sans-serif';
      box.textContent = (opts.lang || 'sv') === 'sv' ? 'Lilin kunde inte starta. Försöker igen…' : 'Lilin couldn’t start. Trying again…';
      document.body.appendChild(box);
      // While it waits, Back still leaves the app instead of doing nothing.
      document.addEventListener('keydown', function (e) {
        if (!box.parentNode || !isBack(e.keyCode)) return;
        e.preventDefault(); e.stopPropagation(); quitApp();
      }, true);
      // Longer each time in a row (up to a minute), so a broken update doesn't spin the TV.
      var again = opts.onFail || function () { root.location.reload(); };
      setTimeout(again, Math.min(60000, 2000 * Math.pow(2, Math.min(crashes, 5))));
    }
    var platform = { lang: opts.lang || 'sv', play: opts.play || 'browser-hevc', android: Boolean(opts.android) };
    var failed = false;
    var splash = opts.splash || ''; // the shell's page, for starting over (startOver)
    function giveUp(why) {
      if (failed) return;
      failed = true;
      try { console.error('Lilin (Rust) stopped: ' + why); } catch (e) { /* no console */ }
      try { teardown(); } catch (e) { /* half built */ }
      fail(why);
    }

    // ---------- canvas and WebGL ----------
    var canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    canvas.style.cssText = 'position:absolute;left:0;top:0;width:1920px;height:1080px;z-index:5;';
    var gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
      preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) return giveUp('no WebGL');
    if (typeof WebAssembly !== 'object') return giveUp('no WebAssembly');

    function shader(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    }
    var VS = [
      'attribute vec2 a_pos; attribute vec2 a_uv; attribute vec4 a_box; attribute vec4 a_p; attribute vec4 a_col;',
      'uniform vec2 u_screen;',
      'varying vec2 v_uv; varying vec2 v_local; varying vec2 v_half; varying vec4 v_p; varying vec4 v_col;',
      'void main() {',
      '  gl_Position = vec4(a_pos.x / u_screen.x * 2.0 - 1.0, 1.0 - a_pos.y / u_screen.y * 2.0, 0.0, 1.0);',
      '  v_uv = a_uv; v_local = a_pos - a_box.xy; v_half = a_box.zw; v_p = a_p; v_col = a_col;',
      '}'].join('\n');
    // One shader draws everything: flat or gradient boxes with rounded corners, soft shadows and glows (a signed
    // distance to the rounded box, feathered), rings, pictures and text (textures), and radial light.
    var FS = [
      '#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif',
      'uniform sampler2D u_tex;',
      'varying vec2 v_uv; varying vec2 v_local; varying vec2 v_half; varying vec4 v_p; varying vec4 v_col;',
      'float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + vec2(r); return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r; }',
      'void main() {',
      '  vec4 c = v_col;',
      '  float mode = v_p.w;',
      '  if (mode > 1.5) {', // radial light: 1 in the middle, 0 at the ellipse's edge
      '    float d = length(v_local / max(v_half, vec2(1.0)));',
      '    gl_FragColor = c * (1.0 - smoothstep(0.0, 1.0, d));',
      '    return;',
      '  }',
      '  if (mode < -0.5) c *= texture2D(u_tex, v_uv).a;', // a picture's shape only, in the box's colour
      '  if (mode > 0.5) c *= texture2D(u_tex, v_uv);',
      '  float r = v_p.x, f = v_p.y, ring = v_p.z;',
      '  if (r > 0.0 || f > 0.0 || ring > 0.0) {',
      '    float d = box(v_local, v_half, min(r, min(v_half.x, v_half.y)));',
      '    float a = f > 0.0 ? 1.0 - smoothstep(-f, f, d) : clamp(0.5 - d, 0.0, 1.0);',
      '    if (ring > 0.0) a *= clamp(0.5 + d + ring, 0.0, 1.0);',
      '    c *= a;',
      '  }',
      '  gl_FragColor = c;',
      '}'].join('\n');
    // Most boxes are plain ones, pictures and text: no shape to work out, so they get a shader that only looks up a
    // texture and tints it. A Fire TV's GPU runs either one a few million times a frame.
    var VS_PLAIN = [
      'attribute vec2 a_pos; attribute vec2 a_uv; attribute vec4 a_p; attribute vec4 a_col;',
      'uniform vec2 u_screen;',
      'varying vec2 v_uv; varying vec4 v_col; varying float v_tex;',
      'void main() {',
      '  gl_Position = vec4(a_pos.x / u_screen.x * 2.0 - 1.0, 1.0 - a_pos.y / u_screen.y * 2.0, 0.0, 1.0);',
      '  v_uv = a_uv; v_col = a_col; v_tex = a_p.w;',
      '}'].join('\n');
    var FS_PLAIN = [
      'precision mediump float;',
      '#ifdef GL_FRAGMENT_PRECISION_HIGH', 'varying highp vec2 v_uv;', '#else', 'varying vec2 v_uv;', '#endif',
      'uniform sampler2D u_tex;',
      'varying vec4 v_col; varying float v_tex;',
      'void main() { gl_FragColor = v_col * mix(vec4(1.0), texture2D(u_tex, v_uv), v_tex); }'].join('\n');
    var stride = FLOATS * 4;
    var MAX_QUADS = 16000;
    var idx = new Uint16Array(MAX_QUADS * 6);
    for (var q = 0; q < MAX_QUADS; q++) {
      idx[q * 6] = q * 4; idx[q * 6 + 1] = q * 4 + 1; idx[q * 6 + 2] = q * 4 + 2;
      idx[q * 6 + 3] = q * 4 + 2; idx[q * 6 + 4] = q * 4 + 1; idx[q * 6 + 5] = q * 4 + 3;
    }
    var prog, plain, using, vbo, white;
    // Everything the GPU holds: built at the start and again after the context was lost (see glLost below).
    function glSetup() {
      var names = ['a_pos', 'a_uv', 'a_box', 'a_p', 'a_col']; // the same slots in both programs
      var program = function (vs, fs) {
        var p = gl.createProgram();
        gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
        gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
        names.forEach(function (n, i) { gl.bindAttribLocation(p, i, n); });
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
        gl.useProgram(p);
        gl.uniform2f(gl.getUniformLocation(p, 'u_screen'), W, H);
        gl.uniform1i(gl.getUniformLocation(p, 'u_tex'), 0);
        return p;
      };
      prog = program(VS, FS);
      using = plain = program(VS_PLAIN, FS_PLAIN);
      vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      [[2, gl.FLOAT, false, 0], [2, gl.FLOAT, false, 8], [4, gl.FLOAT, false, 16], [4, gl.FLOAT, false, 32], [4, gl.UNSIGNED_BYTE, true, 48]]
        .forEach(function (at, i) {
          gl.enableVertexAttribArray(i);
          gl.vertexAttribPointer(i, at[0], at[1], at[2], stride, at[3]);
        });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.DEPTH_TEST);
      gl.viewport(0, 0, W, H);
      white = newTexture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    }
    try { glSetup(); } catch (e) { return giveUp('shader: ' + e.message); }

    function newTexture() {
      var t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }

    // ---------- text: rasterised once per string into an atlas, then drawn as textured boxes ----------
    var fonts = [];
    var pages = [], shelf = { page: 0, x: 0, y: 0, h: 0 };
    // willReadFrequently keeps this canvas in memory (newer engines): every line is read back with getImageData, and
    // from a GPU canvas (Chrome moves those over 256x256 px there) each read stalls the GPU, the video's too.
    var tc = document.createElement('canvas'), tx = tc.getContext('2d', { willReadFrequently: true }) || tc.getContext('2d');
    var mc = document.createElement('canvas').getContext('2d');
    // An engine that knows that option never moves this canvas to the GPU: its pixels go straight into the atlas.
    var inMemory = false;
    try { inMemory = tx.getContextAttributes().willReadFrequently === true; } catch (e) { /* older: read them back */ }
    function newPage() {
      var t = newTexture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, ATLAS, ATLAS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      pages.push(t);
    }
    function textReset() {
      texEpoch++;
      pages.forEach(function (t) { gl.deleteTexture(t); });
      pages = []; shelf = { page: 0, x: 0, y: 0, h: 0 };
      newPage();
    }
    // A spot for a w×h box: along the current shelf, else a new shelf, else the next page; false when all full.
    function place(w, h) {
      if (w > ATLAS || h > ATLAS) return null;
      if (shelf.x + w > ATLAS) { shelf.x = 0; shelf.y += shelf.h + 1; shelf.h = 0; }
      if (shelf.y + h > ATLAS) {
        if (pages.length >= ATLAS_PAGES) return null;
        newPage(); shelf = { page: pages.length - 1, x: 0, y: 0, h: 0 };
      }
      var at = { page: shelf.page, x: shelf.x, y: shelf.y };
      shelf.x += w + 1; shelf.h = Math.max(shelf.h, h);
      return at;
    }

    // What the canvas shows now (see gl_frame), and a count that moves whenever a texture's pixels move.
    var shown = null, shownB = null, shownWords = -1, shownBatches = -1, shownEpoch = -1, texEpoch = 0;
    function same(a, b, n) {
      if (!b) return false;
      for (var i = 0; i < n; i++) if (a[i] !== b[i]) return false;
      return true;
    }

    // ---------- the still background, painted once (see gl_frame) ----------
    var QUAD = 4 * FLOATS; // numbers per box
    var layer = { fb: null, tex: null, n: 0, screens: 0, bad: false }; // n: how many of the frame's first boxes it holds
    // One box over the whole screen showing the layer (a framebuffer's rows run bottom to top, so upside down).
    var LAYER_BOX = (function () {
      var f = new Float32Array(QUAD), c = new Uint32Array(f.buffer);
      [[0, 0, 0, 1], [W, 0, 1, 1], [0, H, 0, 0], [W, H, 1, 0]].forEach(function (v, i) {
        f.set([v[0], v[1], v[2], v[3], W / 2, H / 2, W / 2, H / 2, 0, 0, 0, 1], i * FLOATS);
        c[i * FLOATS + 12] = 0xffffffff;
      });
      return f;
    })();
    function layerReady() {
      if (layer.bad) return false;
      if (layer.fb) return true;
      layer.tex = newTexture();
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      layer.fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, layer.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, layer.tex, 0);
      layer.bad = gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return !layer.bad;
    }
    // How many boxes from the start are exactly as in the last frame, on the same textures.
    function stillQuads(now, words, bt, nb) {
      var n = Math.min(words, shownWords), i = 0;
      while (i < n && now[i] === shown[i]) i++;
      var q = Math.floor(i / QUAD);
      for (var b = 0; b < nb && bt[b * 4 + 2] < q; b++) {
        var o = b * 4;
        if (o >= shownBatches || bt[o] !== shownB[o] || bt[o + 1] !== shownB[o + 1] || bt[o + 2] !== shownB[o + 2]) return bt[o + 2];
        if (bt[o + 3] !== shownB[o + 3]) q = Math.min(q, bt[o + 2] + Math.min(bt[o + 3], shownB[o + 3]));
      }
      return q;
    }
    // The room: a screen starts with one flat box over everything. Then the screen is simply cleared to that colour, which
    // costs the GPU next to nothing. Its colour (r, g, b, a), or null.
    function roomColour(f, quads) {
      if (!quads || f[0] !== 0 || f[1] !== 0 || f[39] !== W || f[40] !== H || f[8] || f[9] || f[10] || f[11]) return null;
      var c = new Uint32Array(f.buffer, f.byteOffset, QUAD), k = c[12];
      if (k >>> 24 !== 255 || c[25] !== k || c[38] !== k || c[51] !== k) return null;
      return [(k & 255) / 255, (k >>> 8 & 255) / 255, (k >>> 16 & 255) / 255, 1];
    }
    function wipe(c) {
      gl.clearColor(c ? c[0] : 0, c ? c[1] : 0, c ? c[2] : 0, c ? 1 : 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    // The background among them: up to the last big box (small ones after it, a card or a button, are about to move).
    // screens: how much painting it saves, in whole screens.
    function backdropEnd(f, from, still, quads) {
      var n = 0, px = 0, at = 0;
      for (var q = from; q < still && q < quads; q++) {
        var o = q * QUAD, a = (f[o + 39] - f[o]) * (f[o + 40] - f[o + 1]) / (W * H);
        px += a;
        // (gfx.rs shade() is a grid of plain boxes with square corners: those count from much smaller.)
        var plain = f[o + 8] === 0 && f[o + 9] === 0 && f[o + 10] === 0 && f[o + 11] === 0;
        if (a > (plain ? 0.002 : 0.05)) { n = q + 1; at = px; }
      }
      return { n: n, screens: at };
    }
    // Draws the frame's boxes from..to: one call per run on the same texture and shader.
    function boxes(f, bt, nb, from, to) {
      for (var i = 0; i < nb; i++) {
        var kind = bt[i * 4], tex = bt[i * 4 + 1], a = Math.max(from, bt[i * 4 + 2]), z = Math.min(to, bt[i * 4 + 2] + bt[i * 4 + 3]);
        if (z <= a) continue;
        gl.bindTexture(gl.TEXTURE_2D, (kind === 1 ? images[tex + idBase] : kind === 2 ? pages[tex] : white) || white);
        while (a < z) {
          var p = shaped(f, a) ? prog : plain, n = a + 1;
          while (n < z && (shaped(f, n) ? prog : plain) === p) n++;
          if (p !== using) { gl.useProgram(p); using = p; }
          gl.drawElements(gl.TRIANGLES, (n - a) * 6, gl.UNSIGNED_SHORT, a * 12);
          a = n;
        }
      }
    }
    // Rounded, soft, a ring, light, or a picture's shape only: what the big shader is for.
    function shaped(f, q) {
      var o = q * QUAD + 8;
      return f[o] !== 0 || f[o + 1] !== 0 || f[o + 2] !== 0 || (f[o + 3] !== 0 && f[o + 3] !== 1);
    }

    // Is a title's logo art mostly white lettering? (The website's logoIsLight, public/app.js.) It vanishes on a light
    // theme's page, so the app draws it dark there. Only TMDB's PNGs: posters and backdrops are JPEGs.
    function whiteLogo(url, pic) {
      if (!/image\.tmdb\.org\/.*\.png$/i.test(url)) return false;
      try {
        var c = document.createElement('canvas'); c.width = 48; c.height = 24;
        var g = c.getContext('2d'); g.drawImage(pic, 0, 0, 48, 24);
        var d = g.getImageData(0, 0, 48, 24).data, sum = 0, n = 0;
        for (var i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255; n++; }
        return n > 0 && sum / n > 0.62;
      } catch (e) { return false; }
    }

    // ---------- images: fetched as blobs (no CORS taint), decoded off the main thread ----------
    var images = {}; // id -> texture
    var loading = {}; // id -> true while fetching (image_free during a load drops the result)
    function decode(blob) {
      if (typeof createImageBitmap === 'function') return createImageBitmap(blob, { premultiplyAlpha: 'premultiply' })
        .catch(function () { return createImageBitmap(blob); });
      return new Promise(function (ok, bad) {
        var u = URL.createObjectURL(blob), i = new Image();
        i.onload = function () { URL.revokeObjectURL(u); ok(i); };
        i.onerror = function () { URL.revokeObjectURL(u); bad(new Error('decode')); };
        i.src = u;
      });
    }

    // ---------- AVPlay ----------
    var av = root.webapis && root.webapis.avplay;
    var avObject = null;
    // Samsung's own screensaver comes on during a video too unless the app says otherwise: off while it plays, back on
    // when it's paused or closed. (LG and Android see for themselves that a video is playing.)
    function saver(on) {
      try {
        var c = root.webapis.appcommon, S = c.AppCommonScreenSaverState;
        c.setScreenSaver(on ? S.SCREEN_SAVER_ON : S.SCREEN_SAVER_OFF, function () {}, function () {});
      } catch (e) { /* not a Samsung */ }
    }

    // ---------- the WebAssembly instance ----------
    var inst = null, mem = null, ex = null;
    var dec = typeof TextDecoder === 'function' ? new TextDecoder('utf-8') : null;
    var enc = typeof TextEncoder === 'function' ? new TextEncoder() : null;
    function bytes() { return new Uint8Array(mem.buffer); }
    function str(ptr, len) {
      if (!len) return '';
      var b = new Uint8Array(mem.buffer, ptr, len);
      if (dec) return dec.decode(b);
      var s = ''; for (var i = 0; i < len; i++) s += String.fromCharCode(b[i]);
      return decodeURIComponent(escape(s));
    }
    function utf8(s) {
      if (enc) return enc.encode(s);
      var u = unescape(encodeURIComponent(s)), out = new Uint8Array(u.length);
      for (var i = 0; i < u.length; i++) out[i] = u.charCodeAt(i);
      return out;
    }
    // Copies bytes into Rust's memory (Rust owns them afterwards) and returns the pointer.
    function give(b) {
      if (!b.length) return 0;
      var p = ex.alloc(b.length);
      bytes().set(b, p);
      return p;
    }
    function scratch() { return new Float64Array(mem.buffer, ex.scratch(), 16); }
    // A string answer: pointer in scratch[0], length in scratch[1].
    function answer(s) {
      var b = utf8(s == null ? '' : String(s));
      var p = give(b), sc = scratch();
      sc[0] = p; sc[1] = b.length;
      return 1;
    }
    function guard(fn) {
      return function () {
        if (failed) return 0;
        try { return fn.apply(null, arguments); } catch (e) { giveUp(e && e.message || String(e)); return 0; }
      };
    }

    var timers = {};
    var frameAsked = false;
    function onFrame(t) {
      frameAsked = false;
      if (failed) return;
      try { ex.frame(t); } catch (e) { giveUp('frame: ' + (e && e.message || e)); }
      if (uploads.length) uploadOne();
    }
    // Pictures ready for the GPU. Handing one over holds the page up for some milliseconds: while things move it's one a
    // frame, or a row's posters landing together would stop the row mid-slide.
    var uploads = [];
    function uploadOne() {
      var next = uploads.shift();
      if (next && !failed) next();
      if (uploads.length) env.request_frame();
    }

    // Under the canvas (which can be see-through, for the video) the browser lays the page itself, every frame. The
    // shell's page is two gradients for its splash: one flat colour is less to paint.
    var FLAT = '#0E070E';
    function pageBack(bg) {
      document.documentElement.style.background = bg;
      document.body.style.background = bg;
    }
    var env = {
      log: function (p, n) { try { console.log('[lilin] ' + str(p, n)); } catch (e) { /* none */ } },
      now: function () { return root.performance ? performance.now() : Date.now(); },
      wall: function () { return Date.now(); },
      tz: function () { return -new Date().getTimezoneOffset(); },
      request_frame: function () { if (!frameAsked) { frameAsked = true; requestAnimationFrame(onFrame); } },
      set_timer: function (id, ms) {
        clearTimeout(timers[id]);
        timers[id] = setTimeout(guard(function () { delete timers[id]; ex.timer(id); }), ms);
      },
      clear_timer: function (id) { clearTimeout(timers[id]); delete timers[id]; },
      http: function (id, mp, ml, up, ul, hp, hl, bp, bl) {
        var method = str(mp, ml), url = str(up, ul), hs = str(hp, hl), body = bl ? str(bp, bl) : undefined;
        var headers = {};
        hs.split('\n').forEach(function (line) { var i = line.indexOf(':'); if (i > 0) headers[line.slice(0, i)] = line.slice(i + 1).replace(/^\s+/, ''); });
        // A connection can die without a word (wifi asleep, a router swapping lines): with no limit the screen, or the
        // player waiting for its link, sat on "Loading…" for good. A read that gets no answer in time, or finds the
        // server restarting (502, 504, Cloudflare's 52x), is asked again twice. A write is sent once.
        var get = method === 'GET';
        // Samsung and LG wait inside /api/play-link while a copy is made for them (server.js tizenLink): no limit there.
        var limit = /\/api\/play-link\?/.test(url) ? (platform.android ? 25000 : 0) : get ? 20000 : 90000;
        function ask() {
          var ctrl = typeof AbortController === 'function' ? new AbortController() : null, timer = null;
          var p = fetch(url, { method: method, headers: headers, body: body, credentials: 'omit', signal: ctrl ? ctrl.signal : undefined })
            .then(function (r) { return r.arrayBuffer().then(function (buf) { return { status: r.status, body: new Uint8Array(buf) }; }); });
          var late = new Promise(function (ok, bad) {
            if (limit) timer = setTimeout(function () { bad(new Error('timeout')); if (ctrl) ctrl.abort(); }, limit);
          });
          return Promise.race([p, late]).catch(function (e) {
            return { status: 0, body: utf8(String(e && e.message || e)) };
          }).then(function (res) { clearTimeout(timer); return res; });
        }
        function answered(res, n) {
          var again = get && n < 2 && !failed && (res.status === 0 || res.status === 502 || res.status === 504 || (res.status >= 520 && res.status <= 524));
          if (!again) return res;
          return new Promise(function (ok) { setTimeout(ok, 1000 + 2000 * n); }).then(ask).then(function (r) { return answered(r, n + 1); });
        }
        ask().then(function (res) { return answered(res, 0); }).then(guard(function (res) {
          ex.http_done(id, res.status, give(res.body), res.body.length);
        }));
      },
      store_get: function (kp, kl) {
        var v = null;
        try { v = localStorage.getItem(str(kp, kl)); } catch (e) { /* private */ }
        if (v == null) return 0;
        return answer(v);
      },
      store_set: function (kp, kl, vp, vl) { try { localStorage.setItem(str(kp, kl), str(vp, vl)); } catch (e) { /* full */ } },
      store_del: function (kp, kl) { try { localStorage.removeItem(str(kp, kl)); } catch (e) { /* none */ } },
      // A font: CSS font, line height, and an optional shadow (blur, colour as 0xRRGGBBAA, y offset).
      font_def: function (id, cp, cl, line, blur, rgba, dy) {
        fonts[id] = { css: str(cp, cl), line: line, blur: blur, color: 'rgba(' + (rgba >>> 24 & 255) + ',' + (rgba >>> 16 & 255) + ',' +
          (rgba >>> 8 & 255) + ',' + ((rgba & 255) / 255).toFixed(3) + ')', dy: dy };
      },
      text_measure: function (font, p, n) { mc.font = fonts[font].css; return mc.measureText(str(p, n)).width; },
      // Rasterises a line of text in white (Rust tints it) into the atlas. scratch: page, x, y, w, h, pad, width.
      text_make: function (font, p, n) {
        var f = fonts[font], text = str(p, n);
        mc.font = f.css;
        var width = Math.ceil(mc.measureText(text).width);
        var pad = Math.ceil(f.blur * 1.5) + 2 + Math.abs(f.dy);
        var w = width + pad * 2, h = Math.ceil(f.line) + pad * 2;
        var at = place(w, h);
        if (!at) return 0;
        tc.width = w; tc.height = h;
        tx.clearRect(0, 0, w, h);
        tx.font = f.css;
        tx.textBaseline = 'middle';
        tx.fillStyle = '#fff';
        if (f.blur > 0) { tx.shadowBlur = f.blur; tx.shadowColor = f.color; tx.shadowOffsetY = f.dy; }
        tx.fillText(text, pad, pad + f.line / 2 + 1);
        gl.bindTexture(gl.TEXTURE_2D, pages[at.page]);
        // Upload the pixels, not the canvas: Chrome 69 (Samsung TVs) moves canvases over 256x256 px of area to the GPU,
        // and a texSubImage2D straight from such a canvas comes out blank there (long subtitle lines went missing).
        gl.texSubImage2D(gl.TEXTURE_2D, 0, at.x, at.y, gl.RGBA, gl.UNSIGNED_BYTE, inMemory ? tc : tx.getImageData(0, 0, w, h));
        var sc = scratch();
        sc[0] = at.page; sc[1] = at.x; sc[2] = at.y; sc[3] = w; sc[4] = h; sc[5] = pad; sc[6] = width;
        return 1;
      },
      text_reset: textReset,
      image_load: function (id, up, ul) {
        var url = str(up, ul);
        loading[id] = true;
        // The Accept of the TV's own <img>: hosts that pick a format (SVT's format=auto) must not send AVIF.
        var headers = { Accept: 'image/webp,image/apng,image/*,*/*;q=0.8' };
        // Lilin's own pictures (Continue watching frames) need the TV's session, like its API calls.
        if (/\/api\/media\//.test(url)) {
          headers['X-Lilin-TV'] = '1';
          var tok = null;
          try { tok = root.localStorage.getItem('lilin:tv-session'); } catch (e) { /* blocked */ }
          if (tok && tok !== 'home') headers['X-Lilin-Session'] = tok;
        }
        // A picture an <img> once loaded (the old JS TV app) sits in the WebView's cache without CORS headers: TMDB
        // only sends them when asked and doesn't Vary on Origin, so that copy fails this fetch. Then fetch it again
        // past the cache, which also stores a copy with the headers for next time.
        // Only six pictures load at once (img.rs), so a connection that stalls must not hold its slot for good:
        // each try gets 15 s, then it counts as failed.
        function get(cache) {
          var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
          var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 15000);
          var done = function (x) { clearTimeout(timer); return x; };
          var p = fetch(url, { credentials: 'omit', headers: headers, cache: cache, signal: ctrl ? ctrl.signal : undefined }).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.blob();
          });
          if (!ctrl) p = Promise.race([p, new Promise(function (ok, bad) { setTimeout(function () { bad(new Error('timeout')); }, 15000); })]);
          return p.then(done, function (err) { done(); throw err; });
        }
        // A dropped connection or a busy CDN (5xx, 429) gets two more tries, a moment apart; a 404 doesn't.
        function retry(n, err) {
          var m = /^HTTP (\d+)/.exec(err && err.message);
          if (!loading[id] || n >= 2 || (m && !/^(5\d\d|429|408)$/.test(m[1]))) throw err;
          return new Promise(function (ok) { setTimeout(ok, 1500 * (n + 1)); }).then(function () {
            return get('reload').catch(function (e) { return retry(n + 1, e); });
          });
        }
        if (url === markUrl && mark) { // decoded before the app started (markReady): on the GPU before the first frame
          var first = mark;
          mark = null;
          Promise.resolve().then(guard(function () { upload(first); }));
        } else get('default').catch(function (err) { return retry(0, err); }).then(decode).then(guard(function (pic) {
          uploads.push(guard(function () { upload(pic); }));
          if (!frameAsked) uploadOne();
        })).catch(guard(function () {
          if (!loading[id]) return;
          delete loading[id];
          ex.image_done(id, 0, 0, 0);
        }));
        function upload(pic) {
          if (!loading[id]) { if (pic.close) pic.close(); return; }
          delete loading[id];
          var t = newTexture();
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pic);
          images[id] = t;
          var w = pic.width, h = pic.height, white = whiteLogo(url, pic);
          if (pic.close) pic.close();
          ex.image_done(id, white ? 2 : 1, w, h); // 2: white lettering
        }
      },
      image_free: function (id) {
        delete loading[id];
        if (images[id]) { gl.deleteTexture(images[id]); delete images[id]; }
      },
      // One frame: all boxes in one buffer, then one draw call per run of boxes on the same texture.
      // batches: [kind (0 plain, 1 image, 2 text page), texture id, first box, box count] × n
      gl_frame: function (vp, quads, bp, nb, clear) {
        // The same boxes on the same textures as the frame on screen (a timer or an answer that changed nothing):
        // the canvas keeps that frame, so the GPU and the page's compositing get a rest.
        var words = quads * QUAD, now = new Int32Array(mem.buffer, vp, words), bt = new Int32Array(mem.buffer, bp, nb * 4);
        if (shownEpoch === texEpoch && shownWords === words && shownBatches === nb * 4 && same(now, shown, words) && same(bt, shownB, nb * 4)) return;
        var still = shownEpoch === texEpoch ? stillQuads(now, words, bt, nb) : 0;
        if (!shown || shown.length < words) shown = new Int32Array(words + 4096);
        if (!shownB || shownB.length < nb * 4) shownB = new Int32Array(nb * 4 + 256);
        shown.set(now); shownB.set(bt);
        shownWords = words; shownBatches = nb * 4; shownEpoch = texEpoch;
        if (!quads) { layer.n = 0; wipe(null); return; }
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, (quads + 1) * 4 * stride, gl.STREAM_DRAW);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Uint8Array(mem.buffer, vp, quads * 4 * stride));
        // The still background (the room, its picture and the shades over it: most of what a frame paints) is painted
        // once into a texture and laid down as one box from then on. A Fire TV Stick's GPU can't paint the whole
        // screen six times over 60 times a second, and nothing looks any different: it's the same pixels.
        if (still < layer.n) layer.n = 0;
        var f = new Float32Array(mem.buffer, vp, words), room = roomColour(f, quads), first = room ? 1 : 0;
        var to = backdropEnd(f, first, still, quads);
        if (to.n > layer.n && to.screens - layer.screens * (layer.n ? 1 : 0) > 0.8 && layerReady()) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, layer.fb);
          wipe(room);
          boxes(f, bt, nb, first, to.n);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          layer.n = to.n; layer.screens = to.screens;
        }
        wipe(room);
        if (layer.n) {
          if (using !== plain) { gl.useProgram(plain); using = plain; }
          gl.bufferSubData(gl.ARRAY_BUFFER, quads * 4 * stride, LAYER_BOX);
          gl.disable(gl.BLEND); // a plain copy, see-through parts and all
          gl.bindTexture(gl.TEXTURE_2D, layer.tex);
          gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, quads * 12);
          gl.enable(gl.BLEND);
        }
        boxes(f, bt, nb, layer.n || first, quads);
      },
      // The page under the canvas: velvet normally, see-through while a video plays (AVPlay draws below the page).
      video_mode: function (on) {
        pageBack(on ? 'transparent' : FLAT);
        // The menus' painted background (8 MB on the GPU) goes too; the next menu that wants one makes it again.
        if (on && layer.fb) {
          gl.deleteFramebuffer(layer.fb); gl.deleteTexture(layer.tex);
          layer.fb = layer.tex = null; layer.n = 0; layer.screens = 0;
        }
      },
      exit_app: function () { try { tizen.application.getCurrentApplication().exit(); } catch (e) { /* a desktop browser */ } },
      reload_js: function () { giveUp('asked for the JavaScript app'); },

      // ---- AVPlay (events come back through av_event: 1 buffering start, 2 buffering done, 3 time ms,
      // 4 completed, 5 error, 6 prepared, 7 prepare failed, 8 seek done, 9 seek failed) ----
      av_ok: function () { return av ? 1 : 0; },
      av_open: guard(function (up, ul) {
        // Samsung's video plane needs this <object>; on LG (webOS) the shell plays in its own <video>, and the object
        // would only show Chromium's "Couldn't load plugin" label over the picture.
        if (!avObject && !/Web0S|webOS/i.test(navigator.userAgent || '')) {
          avObject = document.createElement('object');
          avObject.type = 'application/avplayer';
          avObject.style.cssText = 'position:absolute;left:0;top:0;width:1920px;height:1080px;z-index:0;';
          document.body.insertBefore(avObject, document.body.firstChild);
        }
        av.open(str(up, ul));
        av.setDisplayRect(0, 0, 1920, 1080);
        try { av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX'); } catch (e) { /* older firmware */ }
        var ev = function (k, v, s) { return guard(function () { var b = utf8(s || ''); ex.av_event(k, v || 0, give(b), b.length); }); };
        av.setListener({
          onbufferingstart: function () { ev(1)(); },
          onbufferingcomplete: function () { ev(2)(); },
          oncurrentplaytime: function (ms) { ev(3, ms)(); },
          onstreamcompleted: function () { saver(true); ev(4)(); },
          onerror: function (e) { ev(5, 0, String(e))(); },
          onevent: function () {},
        });
        av.prepareAsync(function () { ev(6, av.getDuration())(); }, function (e) { ev(7, 0, String(e && (e.message || e.name) || e))(); });
        return 1;
      }),
      av_play: function () { try { av.play(); saver(false); return 1; } catch (e) { return 0; } },
      av_pause: function () { try { av.pause(); saver(true); return 1; } catch (e) { return 0; } },
      av_seek: function (ms) {
        var ev = function (k, s) { return guard(function () { var b = utf8(s || ''); ex.av_event(k, 0, give(b), b.length); }); };
        try { av.seekTo(Math.floor(ms), function () { ev(8)(); }, function (e) { ev(9, String(e && (e.message || e.name) || e))(); }); return 1; } catch (e) { return 0; }
      },
      av_time: function () { try { return av.getCurrentTime(); } catch (e) { return -1; } },
      av_close: function () {
        saver(true);
        try { av.stop(); } catch (e) { /* already */ }
        try { av.close(); } catch (e) { /* already */ }
        if (avObject && avObject.parentNode) avObject.parentNode.removeChild(avObject);
        avObject = null;
      },
      // Audio tracks as JSON: [{ index, language, channels, codec }], and the one playing (or -1).
      av_audio: function () {
        var out = [], cur = -1;
        try {
          av.getTotalTrackInfo().forEach(function (t) {
            if (t.type !== 'AUDIO') return;
            var info = {}; try { info = JSON.parse(t.extra_info); } catch (e) { /* none */ }
            out.push({ index: t.index, language: info.language || '', channels: Number(info.channels) || 0, codec: info.fourCC || '' });
          });
          var c = av.getCurrentStreamInfo().filter(function (t) { return t.type === 'AUDIO'; })[0];
          cur = c ? c.index : -1;
        } catch (e) { /* not ready */ }
        return answer(JSON.stringify({ tracks: out, current: cur }));
      },
      av_select_audio: function (i) { try { av.setSelectTrack('AUDIO', i); return 1; } catch (e) { return 0; } },
      // Samsung: when the picture moves during playback, the <object> must move with it, or the new rect stays black.
      av_rect: function (x, y, w, h) {
        if (avObject) avObject.style.cssText = 'position:absolute;left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + h + 'px;z-index:0;';
        try { av.setDisplayRect(x, y, w, h); } catch (e) { /* not open */ }
      },
      platform: function () { return answer(JSON.stringify(platform)); },
      // ---- newer versions (updates.rs) ----
      restart_app: function () { setTimeout(startOver, 0); }, // not from inside Rust: this takes it down
      app_update: function (code) {
        var N = root.LilinNative;
        if (!platform.android || !N || !root.__mq || !N.versionCode || !(code > N.versionCode())) return 0;
        if (N.updatesItself && N.updatesItself(code)) return 1;
        root.__mq.handlers.update = guard(function (e) {
          var b = utf8(String(e.s || ''));
          ex.av_event(11, e.pct || 0, give(b), b.length);
        });
        N.update('/android.apk');
        return 2;
      },
    };
    var wrapped = {};
    Object.keys(env).forEach(function (k) { wrapped[k] = env[k]; });
    // Picture ids as Rust counts them, moved past the ones from before a lost context (see below).
    var idBase = 0;
    wrapped.image_load = function (id, up, ul) { return env.image_load(id + idBase, up, ul); };
    wrapped.image_free = function (id) { return env.image_free(id + idBase); };

    // ---------- a lost GPU context ----------
    // Android TVs (Fire TV above all) take WebGL contexts away under memory pressure or after the app was in the
    // background; without this the screen stayed black for good. The browser hands a new one back after a moment:
    // the shader, buffers and text atlas are built again, Rust forgets every texture (pictures load again), and
    // pictures still loading from before can't land on a new picture's id.
    var lostTimer = null;
    // Not back after 15 s on screen (the browser gave up on WebGL): start the app over, like any other stop.
    // Time in the background doesn't count: the browser may only give it back once the app shows again.
    function armLost() {
      clearTimeout(lostTimer);
      lostTimer = setTimeout(function () {
        if (document.hidden) armLost(); else giveUp('WebGL context lost');
      }, 15000);
    }
    canvas.addEventListener('webglcontextlost', function (e) {
      e.preventDefault(); // without this the browser never gives it back
      canvas.style.visibility = 'hidden'; // the room's velvet page meanwhile, not a broken canvas
      armLost();
    }, false);
    canvas.addEventListener('webglcontextrestored', guard(function () {
      clearTimeout(lostTimer);
      lostTimer = null;
      if (gl.isContextLost()) return; // lost again already: the next restore does this
      glSetup();
      canvas.style.visibility = '';
      if (!ex) return; // still starting: nothing else was on the GPU yet
      if (!ex.gl_restored) { giveUp('WebGL context lost'); return; }
      idBase += 1000000;
      layer.fb = layer.tex = null; layer.n = 0;
      loading = {};
      images = {};
      textReset();
      ex.gl_restored();
    }), false);

    // The server has a newer TV app: fetch its host.js first (this one keeps running if that fails), then take this one
    // down, put the splash back and let the new one start in the same page.
    var startingOver = false;
    function startOver() {
      if (failed || startingOver) return;
      startingOver = true;
      var s = document.createElement('script');
      s.src = server + '/tv-rs/host.js?v=' + Date.now();
      s.onload = function () {
        if (s.parentNode) s.parentNode.removeChild(s);
        if (failed) return;
        failed = true; // timers, answers and frames still on their way stop here
        clearTimeout(lostTimer);
        try { teardown(); } catch (e) { /* half built */ }
        var app = document.getElementById('app');
        if (app) app.innerHTML = splash;
        root.LilinTvHost.start(opts);
        try { gl.getExtension('WEBGL_lose_context').loseContext(); } catch (e) { /* freed with the canvas */ }
      };
      s.onerror = function () { startingOver = false; if (s.parentNode) s.parentNode.removeChild(s); };
      document.head.appendChild(s);
    }

    function teardown() {
      stopLight();
      Object.keys(timers).forEach(function (k) { clearTimeout(timers[k]); });
      timers = {};
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('keyup', onKeyUp, true);
      (MOUSE || []).forEach(function (m) { document.removeEventListener(m[0], m[1], true); });
      clearTimeout(downHeld);
      clearTimeout(okHeld);
      document.removeEventListener('visibilitychange', onVis);
      if (root.__mq && root.__mq.handlers) { delete root.__mq.handlers.net; delete root.__mq.handlers.update; }
      if (avObject) env.av_close();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      document.documentElement.style.background = '';
      document.body.style.background = '';
    }

    var KEYS = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
      'ChannelUp', 'ChannelDown', 'PreviousChannel', 'Tools', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
    function onKey(e) {
      if (failed || !ex) return;
      // The Android shell's update offer is up over the app: its keys are the dialog's, not the screen's beneath.
      if (document.querySelector('.lil-update')) return;
      // LG says the Magic Remote's pointer came (1536) or went (1537) as if they were keys.
      if (e.keyCode === 1536 || e.keyCode === 1537) { if (e.keyCode === 1537) pointAt(null); return; }
      // A held OK or Back repeats: only the first press counts, or holding OK on a card would open it and then press
      // the next screen's first button too (Play), and holding Back would run through every screen and out.
      if (e.repeat && (e.keyCode === 13 || e.keyCode === 23 || e.keyCode === 10009 || e.keyCode === 27)) { e.preventDefault(); return; }
      // OK on something with more to it (a Continue watching card, an episode): let go is OK, held is its menu. Only on
      // a remote that has shown it says when a button is let go; on any other OK works right away, as everywhere else.
      if (okHeld) { clearTimeout(okHeld); okHeld = 0; }
      if ((e.keyCode === 13 || e.keyCode === 23) && letsGo && ex.holds && ex.holds()) {
        var okCode = e.keyCode;
        okHeld = setTimeout(function () { okHeld = 0; press(MENU, 0); }, 550);
        okUp = function () { press(okCode, 0); };
        e.preventDefault(); e.stopPropagation();
        return;
      }
      var ch = e.key && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey ? e.key.charCodeAt(0) : 0;
      if (press(e.keyCode, ch)) { e.preventDefault(); e.stopPropagation(); }
    }
    var MENU = 10135;
    var letsGo = false; // this remote sends keyup
    var okHeld = 0;     // the wait for "held", while OK is down
    var okUp = null;
    function press(code, ch) {
      if (failed || !ex) return 0;
      try { return ex.key(code, ch); } catch (err) { giveUp('key: ' + (err && err.message || err)); return 0; }
    }
    function onKeyUp(e) {
      letsGo = true;
      if (!okHeld || (e.keyCode !== 13 && e.keyCode !== 23)) return;
      clearTimeout(okHeld);
      okHeld = 0;
      e.preventDefault(); e.stopPropagation();
      okUp();
    }

    // ---------- a pointer: LG's Magic Remote held up, an air mouse, or the mouse in View as TV ----------
    // While LG shows its pointer, OK arrives as a click and not as a key. Rust knows what's where (pointer.rs).
    var lastAt = null;   // the last place told, so a still pointer says nothing
    var moveTo = null;   // the next one, once per frame
    var downAt = null;   // where the button went down (a hand shakes between down and up: that spot counts)
    var downHeld = 0;    // the wait for "held", as for OK
    var turned = 0, turnedAt = 0, wheelAt = 0;
    function whereAt(e) {
      var b = canvas.getBoundingClientRect();
      return b.width && b.height ? [(e.clientX - b.left) * W / b.width, (e.clientY - b.top) * H / b.height] : null;
    }
    function toRust(name, a, b, c) {
      if (failed || !ex || !ex[name]) return;
      try { ex[name](a, b, c); } catch (err) { giveUp(name + ': ' + (err && err.message || err)); }
    }
    function pointAt(p) {
      moveTo = null;
      toRust('point', p ? p[0] : -1, p ? p[1] : -1);
    }
    // The browser makes mouse events out of a finger's tap too (View as TV on a phone): nothing hovers there.
    function finger(e) { return Boolean(e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents); }
    function busy() { return failed || !ex || document.querySelector('.lil-update'); }
    function onMove(e) {
      if (busy() || finger(e)) return;
      var p = whereAt(e);
      if (!p || (lastAt && lastAt[0] === p[0] && lastAt[1] === p[1])) return;
      lastAt = p;
      if (!moveTo) requestAnimationFrame(function () { if (moveTo) pointAt(moveTo); });
      moveTo = p;
    }
    function onDown(e) {
      if (busy() || e.button) return;
      e.preventDefault();
      clearTimeout(downHeld);
      downAt = whereAt(e);
      downHeld = setTimeout(function () { click(1); }, 550);
    }
    function onUp(e) {
      if (e.button || !downAt) return;
      e.preventDefault();
      click(0);
    }
    function click(held) {
      clearTimeout(downHeld);
      var p = downAt;
      downAt = null;
      if (p && !busy()) toRust('tap', p[0], p[1], held);
    }
    function onOut(e) { if (!e.relatedTarget) { lastAt = null; pointAt(null); } }
    // One step of the list per notch, and no faster than it can be followed.
    function onWheel(e) {
      if (busy() || !e.deltaY) return;
      e.preventDefault();
      var t = Date.now();
      if (t - wheelAt > 400 || turned * e.deltaY < 0) turned = 0;
      wheelAt = t;
      turned += e.deltaMode ? e.deltaY * 40 : e.deltaY;
      if (Math.abs(turned) < 40 || t - turnedAt < 140) return;
      turnedAt = t;
      var down = turned > 0 ? 1 : 0;
      turned = 0;
      toRust('wheel', down);
    }
    function onCursor(e) { if (e.detail && e.detail.visibility === false) { lastAt = null; pointAt(null); } }
    var MOUSE = [['mousemove', onMove], ['mousedown', onDown], ['mouseup', onUp], ['mouseout', onOut], ['wheel', onWheel],
      ['cursorStateChange', onCursor]];
    function onVis() {
      if (!document.hidden) {
        texEpoch++; // back on screen: draw the next frame for real, whatever the page kept
        if (lostTimer) armLost(); // still waiting for the GPU: the 15 s start now
      }
      if (ex && !failed) guard(function () { ex.visibility(document.hidden ? 1 : 0); })();
    }

    // Bricolage Grotesque (titles) must be loaded before any text is rasterised; never wait more than 4 s.
    function fontsReady() {
      var waits = [];
      if (root.FontFace && document.fonts) {
        try {
          var face = new FontFace('Bricolage Grotesque', 'url("' + server + '/fonts/bricolage-grotesque-latin.woff2")', { weight: '200 800' });
          document.fonts.add(face);
          waits.push(face.load());
        } catch (e) { /* old engine */ }
      }
      var all = Promise.all(waits).catch(function () {});
      return Promise.race([all, new Promise(function (ok) { setTimeout(ok, 4000); })]);
    }

    // The LiLiN wordmark, decoded before the app starts: its first frame replaces the page's splash, which shows the
    // same one, so it must be there at once (image_load hands it over). Never wait more than 4 s for it either.
    var markUrl = server + '/tv-rs/wordmark.png', mark = null;
    function markReady() {
      var got = fetch(markUrl, { credentials: 'omit' }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.blob();
      }).then(decode).then(function (pic) { mark = pic; }).catch(function () { /* image_load asks again */ });
      return Promise.race([got, new Promise(function (ok) { setTimeout(ok, 4000); })]);
    }

    // A light runs along the splash's line while the app loads. The app goes on with it (ui.rs running_light: the same
    // clock and pace). Only a transform moves, so it stays smooth while the app compiles.
    var light = null;
    function runLight() {
      var line = document.querySelector('#app .shell i');
      if (!line) return;
      light = document.createElement('b');
      light.innerHTML = '<style>@keyframes lilin-light{from{transform:translateX(-120px)}to{transform:translateX(334px)}}</style>';
      light.style.cssText = 'position:absolute;left:0;top:0;width:120px;height:3px;will-change:transform;'
        + 'background:linear-gradient(90deg,rgba(239,232,225,0),#EFE8E1,rgba(239,232,225,0));'
        + 'animation:lilin-light 1.6s linear infinite;animation-delay:-' + Math.round(env.now() % 1600) + 'ms';
      line.style.overflow = 'hidden';
      line.appendChild(light);
    }
    function stopLight() { if (light && light.parentNode) light.parentNode.removeChild(light); light = null; }
    runLight();

    var v = Date.now();
    Promise.all([
      fetch(server + '/tv-rs/lilin_tv.wasm?v=' + v, { credentials: 'omit' }).then(function (r) {
        if (!r.ok) throw new Error('lilin_tv.wasm: HTTP ' + r.status);
        return r.arrayBuffer();
      }),
      fontsReady(),
      markReady(),
    ]).then(function (r) {
      return WebAssembly.instantiate(r[0], { env: wrapped });
    }).then(function (res) {
      inst = res.instance; mem = inst.exports.memory;
      ex = {};
      Object.keys(inst.exports).forEach(function (k) { ex[k] = inst.exports[k]; });
      ex.image_done = function (id, ok, w, h) { return inst.exports.image_done(id - idBase, ok, w, h); };
      textReset();
      try { KEYS.forEach(function (k) { try { tizen.tvinputdevice.registerKey(k); } catch (e) { /* not on this model */ } }); } catch (e) { /* not a TV */ }
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('keyup', onKeyUp, true);
      MOUSE.forEach(function (m) { document.addEventListener(m[0], m[1], { capture: true, passive: false }); });
      document.addEventListener('visibilitychange', onVis);
      // The Android app's 2 s network report ({ bw, buf, br }): the player moves to the adaptive stream on a slow line.
      if (platform.android && root.__mq && root.__mq.handlers) {
        root.__mq.handlers.net = guard(function (e) {
          var b = utf8(JSON.stringify({ bw: e.bw || 0, buf: e.buf || 0, br: e.br || 0 }));
          ex.av_event(10, 0, give(b), b.length);
        });
      }
      var app = document.getElementById('app');
      var b = utf8(server);
      ex.start(give(b), b.length);
      if (failed) return;
      // The app comes in over the page's splash (the same picture, on the app's own background) from its second frame,
      // and the page's goes once it's covered. Until then the app keeps its splash up (pair.rs HANDOVER_MS).
      canvas.style.opacity = '0';
      document.body.appendChild(canvas);
      requestAnimationFrame(function () { requestAnimationFrame(function () {
        canvas.style.transition = 'opacity .25s linear';
        canvas.style.opacity = '1';
      }); });
      setTimeout(function () {
        canvas.style.transition = canvas.style.opacity = '';
        if (app && !failed) { stopLight(); if (!document.body.style.background) pageBack(FLAT); splash = app.innerHTML || splash; opts.splash = splash; app.innerHTML = ''; }
      }, 600);
      // A minute without stopping: the next stop starts the wait from the beginning again.
      setTimeout(function () { if (!failed) try { root.sessionStorage.removeItem('lilin:tv-crashes'); } catch (e) { /* blocked */ } }, 60000);
    }).catch(function (e) { giveUp(e && e.message || String(e)); });
  }

  root.LilinTvHost = { start: start };
})(this);
