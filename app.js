(() => {
  const $ = id => document.getElementById(id);
  const drop = $('drop'), fin = $('f'), pw = $('pw'), go = $('go'), msg = $('msg');
  let file = null, qpdf = null;

  const say = (t, c = '') => { msg.className = c; msg.textContent = t; };
  const ready = () => { go.disabled = !file; };
  const pick = f => {
    if (!f) return;
    file = f; drop.textContent = f.name; say(''); ready();
  };

  drop.onclick = () => fin.click();
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fin.click(); } };
  fin.onchange = e => pick(e.target.files[0]);
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); pick(e.dataTransfer.files[0]); };
  $('show').onclick = e => {
    const h = pw.type === 'password'; pw.type = h ? 'text' : 'password'; e.target.textContent = h ? 'Hide' : 'Show';
  };
  pw.onkeydown = e => { if (e.key === 'Enter' && !go.disabled) go.click(); };

  async function engine() {
    if (!qpdf) qpdf = await Module({ locateFile: () => 'qpdf.wasm', print() {}, printErr() {} });
    return qpdf;
  }

  go.onclick = async () => {
    go.disabled = true; say('Working…');
    let q;
    try {
      q = await engine();
      const data = new Uint8Array(await file.arrayBuffer());
      q.FS.writeFile('/in.pdf', data);
      try { q.FS.unlink('/out.pdf'); } catch (_) {}
      let code;
      try { code = q.callMain(['--password=' + pw.value, '--decrypt', '/in.pdf', '/out.pdf']); }
      catch (e) { code = typeof e === 'number' ? e : (e && e.status) ?? 2; }
      // 0 = ok, 3 = ok with warnings
      let out = null;
      try { out = q.FS.readFile('/out.pdf'); } catch (_) {}
      if (!out || !out.length || (code !== 0 && code !== 3)) {
        say('Could not unlock. Check the password, or the file may not be a valid PDF.', 'err');
      } else {
        const name = file.name.replace(/\.pdf$/i, '') + '_unlocked.pdf';
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([out], { type: 'application/pdf' }));
        a.download = name; document.body.appendChild(a); a.click(); a.remove();
        say('Done. Saved as ' + name, 'ok');
      }
    } catch (e) {
      say('Something went wrong: ' + (e.message || e), 'err');
    } finally {
      if (q) for (const p of ['/in.pdf', '/out.pdf']) try { q.FS.unlink(p); } catch (_) {}
      pw.value = ''; ready();
    }
  };
})();
