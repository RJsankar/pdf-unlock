(() => {
  'use strict';
  const MAX_FILES = 50;
  const $ = id => document.getElementById(id);
  const drop = $('drop'), fin = $('f'), pw = $('pw'), go = $('go'), msg = $('msg'),
        list = $('list'), count = $('count'), clear = $('clear'), prog = $('prog'), fill = $('fill');
  let items = [];          // {file, status:'', cls:''}
  let busy = false, qpdf = null;

  const say = (t, c = '') => { msg.className = c; msg.textContent = t; };

  /* ---------- UI ---------- */
  function render() {
    list.textContent = '';
    items.forEach((it, i) => {
      const li = document.createElement('li');
      const n = document.createElement('span'); n.className = 'n'; n.textContent = it.file.name; n.title = it.file.name;
      const s = document.createElement('span'); s.className = 's ' + it.cls; s.textContent = it.status || fmt(it.file.size);
      const x = document.createElement('button'); x.type = 'button'; x.textContent = '×'; x.title = 'Remove';
      x.setAttribute('aria-label', 'Remove ' + it.file.name); x.disabled = busy;
      x.onclick = () => { items.splice(i, 1); render(); };
      li.append(n, s, x); list.append(li);
    });
    count.textContent = items.length ? items.length + ' file' + (items.length > 1 ? 's' : '') : '';
    clear.hidden = !items.length; clear.disabled = busy;
    go.disabled = busy || !items.length;
    go.textContent = items.length > 1 ? 'Remove password from ' + items.length + ' files' : 'Remove password';
  }
  const fmt = b => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(1) + ' MB';

  function add(files) {
    if (busy) return;
    let skipped = 0, over = 0;
    for (const f of files) {
      if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { skipped++; continue; }
      if (items.some(it => it.file.name === f.name && it.file.size === f.size && it.file.lastModified === f.lastModified)) continue;
      if (items.length >= MAX_FILES) { over++; continue; }
      items.push({ file: f, status: '', cls: '' });
    }
    say(skipped || over ? [skipped && skipped + ' non-PDF skipped', over && over + ' over the ' + MAX_FILES + '-file limit'].filter(Boolean).join(', ') + '.' : '', skipped || over ? 'err' : '');
    render();
  }

  drop.onclick = () => fin.click();
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fin.click(); } };
  fin.onchange = e => { add([...e.target.files]); fin.value = ''; };
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); add([...e.dataTransfer.files]); };
  clear.onclick = () => { items = []; say(''); render(); };
  $('show').onclick = e => { const h = pw.type === 'password'; pw.type = h ? 'text' : 'password'; e.target.textContent = h ? 'Hide' : 'Show'; };
  pw.onkeydown = e => { if (e.key === 'Enter' && !go.disabled) go.click(); };

  /* ---------- qpdf ---------- */
  let sink = [], capturing = false;
  async function engine() {
    if (!qpdf) {
      // This qpdf build writes straight to console.log/console.error, so capture it there while a command runs.
      const L = console.log, E = console.error;
      console.log = (...a) => capturing ? sink.push(a.join(' ')) : L.apply(console, a);
      console.error = (...a) => capturing ? sink.push(a.join(' ')) : E.apply(console, a);
      qpdf = await Module({ locateFile: () => 'qpdf.wasm' });
    }
    return qpdf;
  }
  function run(q, args) {
    sink = []; capturing = true;
    let code;
    try { code = q.callMain(args); }
    catch (e) { code = typeof e === 'number' ? e : (e && e.status) ?? 2; }
    finally { capturing = false; }
    return { code, log: sink.join('\n') };
  }
  const readOut = q => { try { const o = q.FS.readFile('/out.pdf'); return o.length ? o : null; } catch (_) { return null; } };
  async function unlockOne(q, file, password) {
    const orig = new Uint8Array(await file.arrayBuffer());
    q.FS.writeFile('/in.pdf', orig);
    try { q.FS.unlink('/out.pdf'); } catch (_) {}
    try {
      // Try the typed password; if it is rejected, try empty (PDFs that only have edit/print restrictions).
      let r = run(q, ['--password=' + password, '--decrypt', '/in.pdf', '/out.pdf']);
      let usedEmpty = false;
      if (r.code !== 0 && r.code !== 3 && /invalid password/i.test(r.log) && password !== '') {
        try { q.FS.unlink('/out.pdf'); } catch (_) {}
        r = run(q, ['--password=', '--decrypt', '/in.pdf', '/out.pdf']); usedEmpty = true;
      }
      const out = readOut(q);
      if (!out || (r.code !== 0 && r.code !== 3)) {
        return { ok: false, reason: /invalid password/i.test(r.log) ? 'wrong password' : 'not a valid PDF' };
      }
      const info = run(q, ['--password=' + (usedEmpty ? '' : password), '--show-encryption', '/in.pdf']);
      const wasLocked = !/not encrypted/i.test(info.log);
      return { ok: true, data: wasLocked ? out : orig, wasLocked };
    } finally {
      for (const p of ['/in.pdf', '/out.pdf']) try { q.FS.unlink(p); } catch (_) {}
    }
  }

  /* ---------- minimal ZIP (store, UTF-8 names) ---------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = d => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function makeZip(entries) {                       // entries: [{name, data:Uint8Array}]
    const enc = new TextEncoder(), parts = [], central = [];
    let offset = 0;
    const now = new Date();
    const dt = ((now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate()) & 0xFFFF;
    const tm = (now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1) & 0xFFFF;
    for (const e of entries) {
      const name = enc.encode(e.name), crc = crc32(e.data), size = e.data.length;
      if (size > 0xFFFFFFFF || offset > 0xFFFFFFFF) throw new Error('Zip too large (4 GB limit)');
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, tm, true); lh.setUint16(12, dt, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(lh, name, e.data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint16(12, tm, true); ch.setUint16(14, dt, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(ch, name);
      offset += 30 + name.length + size;
    }
    const csize = central.reduce((a, p) => a + (p.byteLength ?? p.length), 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, csize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end], { type: 'application/zip' });
  }

  function save(blob, name) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function uniqueName(base, used) {
    base = base.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') || 'file';
    let name = base, n = 2;
    while (used.has(name.toLowerCase())) name = base.replace(/(\.pdf)?$/i, '') + ' (' + n++ + ').pdf';
    used.add(name.toLowerCase()); return name;
  }

  /* ---------- main ---------- */
  go.onclick = async () => {
    if (busy || !items.length) return;
    busy = true; render(); say(''); prog.hidden = false; fill.style.width = '0';
    items.forEach(it => { it.status = 'waiting'; it.cls = ''; }); render();
    const password = pw.value, results = [], used = new Set();
    let q;
    try {
      q = await engine();
      for (let i = 0; i < items.length; i++) {
        const it = items[i]; it.status = 'working…'; render();
        let r;
        try { r = await unlockOne(q, it.file, password); }
        catch (e) { r = { ok: false, reason: 'could not read file' }; }
        if (r.ok) {
          const base = it.file.name.replace(/\.pdf$/i, '') + (r.wasLocked ? '_unlocked' : '') + '.pdf';
          results.push({ name: uniqueName(base, used), data: r.data });
          it.status = r.wasLocked ? '✓ unlocked' : '✓ was not locked'; it.cls = 'ok';
        } else { it.status = '✗ ' + r.reason; it.cls = 'err'; }
        fill.style.width = ((i + 1) / items.length * 100) + '%'; render();
        await new Promise(r => setTimeout(r));          // let the UI paint
      }
      const failed = items.length - results.length;
      if (!results.length) { say('Nothing could be unlocked. Check the password.', 'err'); }
      else {
        let fname;
        if (results.length === 1 && items.length === 1) { save(new Blob([results[0].data], { type: 'application/pdf' }), results[0].name); fname = results[0].name; }
        else { fname = 'unlocked_pdfs.zip'; save(makeZip(results), fname); }
        say('Saved ' + fname + ' (' + results.length + ' file' + (results.length > 1 ? 's' : '') + ')' + (failed ? '. ' + failed + ' failed, see list.' : '.'), failed ? 'err' : 'ok');
      }
    } catch (e) {
      say('Something went wrong: ' + (e.message || e), 'err');
    } finally {
      pw.value = ''; busy = false; prog.hidden = true; render();
    }
  };
  render();
})();
