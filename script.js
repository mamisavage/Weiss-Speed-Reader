(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  let words = [], position = 0, playing = false, timer = null, loading = false, finished = false;
  let pdfLibrary, sourceLabel = 'METİN';
  const controls = ['play', 'previous', 'next', 'restart', 'progress'];
  let previewDocument = null, previewTask = null, previewVersion = 0;
  let previewPages = [], pageObserver = null, followReading = true, lastPreviewPosition = -1;
  const previewWindow = $('pdf-preview');
  let expandedPreview = false, pinnedPreview = false, previewGesture = null;
  const smallWindow = { x: 12, y: 16, width: 180, height: 300 };
  const largeWindow = { x: 12, y: 16, width: 580, height: 720 };
  function placePreview() {
    const rect = expandedPreview ? largeWindow : smallWindow;
    const width = Math.min(rect.width, window.innerWidth - 16);
    const height = Math.min(rect.height, window.innerHeight - 16);
    const x = Math.max(8, Math.min(rect.x, window.innerWidth - width - 8));
    const y = Math.max(8, Math.min(rect.y, window.innerHeight - height - 8));
    Object.assign(previewWindow.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  }
  function expandPreview(expanded, pinned = false) {
    expandedPreview = expanded;
    pinnedPreview = pinned;
    previewWindow.classList.toggle('expanded', expanded);
    $('preview-toggle').setAttribute('aria-expanded', String(expanded));
    $('preview-toggle').setAttribute('aria-label', pinned ? 'PDF penceresini küçült' : 'PDF penceresini büyüt ve sabitle');
    $('preview-toggle').textContent = pinned ? '−' : '⤢';
    placePreview();
  }
  previewWindow.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse' && !expandedPreview) expandPreview(true);
  });
  previewWindow.addEventListener('pointerleave', () => {
    if (!pinnedPreview && !previewGesture) expandPreview(false);
  });
  $('preview-toggle').addEventListener('click', () => expandPreview(!pinnedPreview, !pinnedPreview));
  function startPreviewGesture(event, resize) {
    if (event.button !== 0) return;
    event.preventDefault();
    if (expandedPreview) expandPreview(true, true);
    const rect = previewWindow.getBoundingClientRect();
    previewGesture = { id: event.pointerId, resize, startX: event.clientX, startY: event.clientY,
      x: rect.left, y: rect.top, width: rect.width, height: rect.height };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function movePreviewGesture(event) {
    const gesture = previewGesture;
    if (!gesture || gesture.id !== event.pointerId) return;
    const rect = expandedPreview ? largeWindow : smallWindow;
    const dx = event.clientX - gesture.startX, dy = event.clientY - gesture.startY;
    if (gesture.resize) {
      rect.width = Math.max(240, Math.min(gesture.width + dx, window.innerWidth - gesture.x - 8));
      rect.height = Math.max(180, Math.min(gesture.height + dy, window.innerHeight - gesture.y - 8));
    } else {
      rect.x = Math.max(8, Math.min(gesture.x + dx, window.innerWidth - gesture.width - 8));
      rect.y = Math.max(8, Math.min(gesture.y + dy, window.innerHeight - gesture.height - 8));
    }
    placePreview();
  }
  for (const [id, resize] of [['preview-drag', false], ['preview-resize', true]]) {
    $(id).addEventListener('pointerdown', event => startPreviewGesture(event, resize));
    $(id).addEventListener('pointermove', movePreviewGesture);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      $(id).addEventListener(type, () => { previewGesture = null; });
    }
    $(id).addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      if (expandedPreview) expandPreview(true, true);
      const box = previewWindow.getBoundingClientRect();
      const rect = expandedPreview ? largeWindow : smallWindow;
      const dx = event.key === 'ArrowLeft' ? -20 : event.key === 'ArrowRight' ? 20 : 0;
      const dy = event.key === 'ArrowUp' ? -20 : event.key === 'ArrowDown' ? 20 : 0;
      if (resize) {
        rect.width = Math.max(240, Math.min(box.width + dx, window.innerWidth - box.left - 8));
        rect.height = Math.max(180, Math.min(box.height + dy, window.innerHeight - box.top - 8));
      } else {
        rect.x = box.left + dx;
        rect.y = box.top + dy;
      }
      placePreview();
    });
  }
  window.addEventListener('resize', placePreview);
  placePreview();
  function clearPreview() {
    previewVersion++;
    pageObserver?.disconnect();
    previewPages = [];
    previewDocument = null;
    if (previewTask) previewTask.destroy().catch(() => {});
    previewTask = null;
    $('pdf-preview').hidden = true;
    $('preview-scroll').replaceChildren();
    setFollowReading(true);
    lastPreviewPosition = -1;
    document.body.classList.remove('has-pdf');
  }
  function setFollowReading(value) {
    followReading = value;
    $('preview-follow').hidden = value;
  }
  function initPreview(dimensions, extracted) {
    const byPage = new Map();
    extracted.forEach((word, index) => {
      if (!byPage.has(word.page)) byPage.set(word.page, []);
      byPage.get(word.page).push({ ...word, index });
    });
    const fragment = document.createDocumentFragment();
    previewPages = dimensions.map((size, index) => {
      const box = document.createElement('div');
      box.className = 'preview-page-box';
      box.dataset.page = index + 1;
      box.style.aspectRatio = size.width + ' / ' + size.height;
      box.setAttribute('aria-label', 'Sayfa ' + (index + 1));
      const label = document.createElement('span');
      label.className = 'preview-page-label';
      label.textContent = 'Sayfa ' + (index + 1);
      const surface = document.createElement('div');
      surface.className = 'preview-surface';
      const marker = document.createElement('div');
      marker.className = 'preview-highlight';
      marker.hidden = true;
      box.append(label, surface, marker);
      fragment.append(box);
      const model = { number: index + 1, box, surface, marker, label, width: 1000,
        height: 1000 * size.height / size.width, words: byPage.get(index + 1) || [],
        hits: [], ready: false, pending: false, visible: false };
      box.addEventListener('click', event => selectPdfWord(model, event));
      return model;
    });
    $('preview-scroll').append(fragment);
    pageObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const model = previewPages[Number(entry.target.dataset.page) - 1];
        if (model) model.visible = entry.isIntersecting;
      }
      pumpPreviewPages();
    }, { root: $('preview-scroll'), rootMargin: '400px' });
    previewPages.forEach(model => pageObserver.observe(model.box));
    sizePreview();
  }
  function sizePreview() {
    for (const model of previewPages) {
      model.surface.style.transform = 'scale(' + model.box.clientWidth / model.width + ')';
    }
    highlightWord(false);
  }
  function highlightWord(scrollToWord = false) {
    const word = words[position];
    for (const model of previewPages) model.marker.hidden = true;
    if (!word?.page) return;
    const model = previewPages[word.page - 1];
    if (!model) return;
    const hit = model.hits.find(hit => hit.index === position);
    if (hit) {
      Object.assign(model.marker.style, { left: 'calc(' + hit.x * 100 + '% - 2px)',
        top: 'calc(' + hit.y * 100 + '% - 2px)', width: 'calc(' + hit.width * 100 + '% + 4px)',
        height: 'calc(' + hit.height * 100 + '% + 4px)' });
      model.marker.hidden = false;
    }
    if (!scrollToWord || !followReading) return;
    const scroll = $('preview-scroll');
    const viewport = scroll.getBoundingClientRect(), box = model.box.getBoundingClientRect();
    const top = box.top + (hit?.y || 0) * box.height;
    const height = hit ? hit.height * box.height : 30;
    if (top < viewport.top + 6 || top + height > viewport.bottom - 6) {
      scroll.scrollTop += top - viewport.top - scroll.clientHeight / 2;
    }
  }
  function syncPreview() {
    if (!previewDocument || !words[position]?.page) return;
    const changed = lastPreviewPosition !== position;
    lastPreviewPosition = position;
    if (followReading) $('preview-page').textContent = 'Sayfa ' + words[position].page + ' / ' + previewPages.length;
    highlightWord(changed);
    pumpPreviewPages();
  }
  function pumpPreviewPages() {
    let available = 2 - previewPages.filter(model => model.pending).length;
    const active = words[position]?.page;
    const candidates = previewPages.filter(model => model.visible || (followReading && model.number === active));
    candidates.sort((a, b) => Number(b.number === active) - Number(a.number === active));
    for (const model of candidates) {
      if (available <= 0) break;
      if (!model.ready && !model.pending && !model.failed) { available--; renderPreviewPage(model); }
    }
    // Keep nearby canvases only; page placeholders preserve the full scroll range.
    for (const model of previewPages) {
      if (model.ready && !model.visible && model.number !== active) {
        model.surface.replaceChildren();
        model.ready = false;
        model.hits = [];
        model.label.hidden = false;
      }
    }
  }
  async function renderPreviewPage(model) {
    const version = previewVersion, pdf = previewDocument;
    model.pending = true;
    try {
      const lib = await getPdfLibrary();
      const page = await pdf.getPage(model.number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 1000 / base.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const container = document.createElement('div');
      container.className = 'preview-text';
      container.setAttribute('aria-hidden', 'true');
      container.style.setProperty('--scale-factor', viewport.scale);
      const content = await page.getTextContent();
      if (version !== previewVersion) return;
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      if (version !== previewVersion) return;
      model.width = viewport.width;
      model.height = viewport.height;
      model.surface.style.width = model.width + 'px';
      model.surface.style.height = model.height + 'px';
      model.surface.replaceChildren(canvas, container);
      model.surface.style.transform = 'scale(' + model.box.clientWidth / model.width + ')';
      const layer = new lib.TextLayer({ textContentSource: content, container, viewport });
      await layer.render();
      if (version !== previewVersion) return;
      const box = model.box.getBoundingClientRect();
      model.hits = model.words.flatMap(word => {
        const node = layer.textDivs[word.item]?.firstChild;
        if (!node || !box.width || !box.height) return [];
        const range = document.createRange();
        range.setStart(node, word.start);
        range.setEnd(node, word.end);
        const rect = range.getBoundingClientRect();
        return rect.width ? [{ index: word.index, x: (rect.left - box.left) / box.width,
          y: (rect.top - box.top) / box.height, width: rect.width / box.width,
          height: rect.height / box.height }] : [];
      });
      model.ready = true;
      model.label.hidden = true;
      $('preview-note').textContent = 'Kaydırarak gez · Kelimeye tıklayarak geç · Üstten taşı';
      highlightWord(followReading && words[position]?.page === model.number);
    } catch (error) {
      if (version === previewVersion) {
        model.failed = true;
        model.label.textContent = 'Sayfa açılamadı. Tekrar denemek için tıkla.';
      }
    } finally {
      model.pending = false;
      if (version === previewVersion) pumpPreviewPages();
    }
  }
  function selectPdfWord(model, event) {
    if (loading) return;
    if (model.failed) { model.failed = false; renderPreviewPage(model); return; }
    if (!model.ready || !model.hits.length) return;
    const box = model.box.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    let best = null, distance = Infinity;
    for (const hit of model.hits) {
      const dx = Math.max(hit.x - x, 0, x - hit.x - hit.width) * box.width;
      const dy = Math.max(hit.y - y, 0, y - hit.y - hit.height) * box.height;
      const score = dx * dx + dy * dy;
      if (score < distance) { best = hit; distance = score; }
    }
    if (!best) return;
    const resume = playing;
    clearTimeout(timer);
    timer = null;
    position = best.index;
    finished = false;
    setFollowReading(true);
    expandPreview(true, true);
    draw();
    highlightWord(true);
    if (resume) schedule();
  }
  function browsePreview() {
    if (!previewDocument) return;
    setFollowReading(false);
    if (expandedPreview) expandPreview(true, true);
  }
  $('preview-scroll').addEventListener('wheel', browsePreview, { passive: true });
  $('preview-scroll').addEventListener('pointerdown', browsePreview, { passive: true });
  $('preview-scroll').addEventListener('keydown', event => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) browsePreview();
  });
  $('preview-scroll').addEventListener('scroll', () => {
    if (followReading) return;
    const top = $('preview-scroll').getBoundingClientRect().top;
    const model = previewPages.find(model => model.box.getBoundingClientRect().bottom > top + 12);
    if (model) $('preview-page').textContent = 'Sayfa ' + model.number + ' / ' + previewPages.length;
  }, { passive: true });
  $('preview-follow').addEventListener('click', () => {
    setFollowReading(true);
    highlightWord(true);
    syncPreview();
  });
  new ResizeObserver(sizePreview).observe($('preview-scroll'));
  function status(message, error = false) {
    $('status').textContent = message;
    $('status').classList.toggle('error', error);
  }
  function draw() {
    const count = words.length;
    $('word').textContent = count ? words[position].text : 'Merhaba.';
    $('word-count').textContent = `${count ? position + 1 : 0} / ${count.toLocaleString('tr-TR')} kelime`;
    const seconds = Math.ceil((finished ? 0 : count - position) * 60 / Number($('speed').value));
    $('remaining').textContent = seconds >= 60 ? `${Math.ceil(seconds / 60)} dk kaldı` : `${seconds} sn kaldı`;
    $('progress').max = Math.max(0, count - 1);
    $('progress').value = position;
    $('page-info').textContent = count ? (words[position].page ? `SAYFA ${words[position].page}` : sourceLabel) : 'PDF VE METİN OKUYUCU';
    $('play').textContent = playing ? 'Ⅱ Duraklat' : finished ? '↺ Tekrar oku' : '▶ Başlat';
    $('state').textContent = loading ? 'YÜKLENİYOR' : playing ? 'OKUNUYOR' : finished ? 'TAMAMLANDI' : count ? 'HAZIR' : 'BEKLİYOR';
    $('hint').textContent = count ? finished ? 'Tamamlandı. Yeni bir hikâyeye hazır mısın?' : playing ? '' : 'Kendi hızında devam et.' : 'İlk kelime için PDF seç veya metin ekle.';
    controls.forEach(id => $(id).disabled = !count || loading);
    $('previous').disabled ||= position === 0;
    $('next').disabled ||= position === count - 1;
    syncPreview();
  }
  function pause() { clearTimeout(timer); timer = null; playing = false; draw(); }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!playing) return;
      if (position >= words.length - 1) {
        finished = true;
        pause();
        status('Okuma tamamlandı. İstersen baştan başlayabilirsin.');
        return;
      }
      position++;
      draw();
      schedule();
    }, 60000 / Number($('speed').value));
  }
  function toggle() {
    if (!words.length || loading) return;
    if (playing) return pause();
    if (finished) position = 0;
    finished = false;
    playing = true;
    draw();
    schedule();
  }
  function seek(index) {
    pause();
    setFollowReading(true);
    finished = false;
    position = Math.max(0, Math.min(words.length - 1, index));
    draw();
  }
  function setWords(nextWords, name, label = 'METİN') {
    pause();
    if (!nextWords[0]?.page) clearPreview();
    sourceLabel = label;
    words = nextWords;
    position = 0;
    finished = false;
    $('file-name').textContent = name;
    draw();
    if (!nextWords[0]?.page && window.matchMedia('(max-width: 900px)').matches) {
      // Dismiss the mobile keyboard before bringing the reader into view.
      if (document.activeElement === $('text-input')) $('text-input').blur();
      requestAnimationFrame(() => document.querySelector('.reader').scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        block: 'start'
      }));
    }
  }
  function updateSpeed() {
    $('speed-value').value = $('speed').value;
    document.querySelectorAll('[data-speed]').forEach(button => {
      const selected = button.dataset.speed === $('speed').value;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    draw();
    if (playing) schedule();
  }
  async function getPdfLibrary() {
    if (!pdfLibrary) {
      // Keep the library and worker pinned to the same release.
      const base = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/';
      pdfLibrary = import(`${base}build/pdf.min.mjs`).then(lib => {
        lib.GlobalWorkerOptions.workerSrc = `${base}build/pdf.worker.min.mjs`;
        return lib;
      }).catch(() => {
        pdfLibrary = null;
        throw new Error('PDF okuyucu yüklenemedi. İnternet bağlantını kontrol edip tekrar dene.');
      });
    }
    return pdfLibrary;
  }
  async function loadPdf(file) {
    if (!file || loading) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return status('Lütfen bir PDF dosyası seç.', true);
    if (file.size > 50 * 1024 * 1024) return status('Lütfen 50 MB veya daha küçük bir PDF seç.', true);
    pause();
    loading = true;
    $('pdf-file').disabled = true;
    $('demo').disabled = true;
    $('load-text').disabled = true;
    draw();
    status('PDF okuyucu hazırlanıyor…');
    let task;
    try {
      const lib = await getPdfLibrary();
      task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
      const pdf = await task.promise;
      const extracted = [];
      const dimensions = [];
      let emptyPages = 0;
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        status(`Metin çıkarılıyor: ${pageNumber} / ${pdf.numPages} sayfa…`);
        const page = await pdf.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        dimensions.push({ width: viewport.width, height: viewport.height });
        const content = await page.getTextContent();
        const before = extracted.length;
        let itemIndex = 0;
        for (const item of content.items) {
          if (typeof item.str !== 'string') continue;
          for (const match of item.str.matchAll(/\S+/gu)) {
            extracted.push({ text: match[0], page: pageNumber, item: itemIndex,
              start: match.index, end: match.index + match[0].length });
          }
          itemIndex++;
        }
        if (extracted.length === before) emptyPages++;
        page.cleanup();
      }
      if (!extracted.length) throw new Error('Bu PDF’de okunabilir metin bulunamadı. Taranmış görüntüler için önce OCR (metin tanıma) gerekir.');
      clearPreview();
      previewDocument = pdf;
      previewTask = task;
      task = null;
      $('pdf-preview').hidden = false;
      document.body.classList.add('has-pdf');
      initPreview(dimensions, extracted);
      setWords(extracted, file.name);
      status(`${extracted.length.toLocaleString('tr-TR')} kelime hazır. Başlat düğmesine basabilirsin.${emptyPages ? ` ${emptyPages} sayfada metin bulunamadı ve bu sayfalar atlandı.` : ''}`);
    } catch (error) {
      const message = error.name === 'PasswordException' ? 'Bu PDF şifreli. Şifresiz bir kopyasını seç.' : error.name === 'InvalidPDFException' ? 'PDF açılamadı. Dosya bozuk veya geçersiz olabilir.' : error.message || 'PDF okunamadı. Başka bir dosya dene.';
      status(message, true);
    } finally {
      if (task) { try { await task.destroy(); } catch (_) { /* UI must remain usable after a failed PDF. */ } }
      loading = false;
      $('pdf-file').disabled = false;
      $('pdf-file').value = '';
      $('demo').disabled = false;
      $('load-text').disabled = false;
      draw();
    }
  }
  $('load-text').addEventListener('click', () => {
    if (loading) return;
    const tokens = $('text-input').value.trim().split(/\s+/u).filter(Boolean);
    if (!tokens.length) {
      status('Lütfen okumak istediğin metni yaz veya yapıştır.', true);
      $('text-input').focus();
      return;
    }
    setWords(tokens.map(text => ({ text, page: null })), 'Eklediğin metin');
    status(`${tokens.length.toLocaleString('tr-TR')} kelime hazır. Başlat düğmesine basabilirsin.`);
  });
  $('pdf-file').addEventListener('change', event => loadPdf(event.target.files[0]));
  ['dragenter', 'dragover'].forEach(type => $('drop-zone').addEventListener(type, event => {
    event.preventDefault();
    $('drop-zone').classList.add('dragover');
  }));
  ['dragleave', 'drop'].forEach(type => $('drop-zone').addEventListener(type, event => {
    event.preventDefault();
    $('drop-zone').classList.remove('dragover');
    if (type === 'drop') loadPdf(event.dataTransfer.files[0]);
  }));
  // Prevent the browser from navigating away when a file misses the drop area.
  window.addEventListener('dragover', event => event.preventDefault());
  window.addEventListener('drop', event => event.preventDefault());
  $('play').addEventListener('click', toggle);
  $('previous').addEventListener('click', () => seek(position - 1));
  $('next').addEventListener('click', () => seek(position + 1));
  $('restart').addEventListener('click', () => seek(0));
  $('progress').addEventListener('input', event => seek(Number(event.target.value)));
  $('speed').addEventListener('input', updateSpeed);
  document.querySelectorAll('[data-speed]').forEach(button => button.addEventListener('click', () => {
    $('speed').value = button.dataset.speed;
    updateSpeed();
  }));
  $('font-size').addEventListener('input', event => {
    $('word').style.fontSize = `${event.target.value}px`;
    $('font-value').value = `${event.target.value} px`;
  });
  $('demo').addEventListener('click', () => {
    pause();
    const sample = 'Akışa hoş geldin. Bazen bir kitabı okumak için ihtiyacın olan tek şey küçük bir başlangıçtır. Burada kelimeler sırayla karşına gelir. Gözlerini ekranda tut ve kendi ritmini bul. Okuma hızı kaydırıcısı ile hızını dilediğin an değiştirebilirsin. Acele etmen gerekmiyor. İstersen durakla, bir kelime geri git ve yeniden devam et. Şimdi kendi PDF dosyanı seçerek bu yolculuğa başlayabilirsin.';
    setWords(sample.split(/\s+/u).map(text => ({ text, page: null })), 'Akış · Örnek metin', 'ÖRNEK METİN');
    status('Örnek metin hazır. Başlat düğmesine ya da boşluk tuşuna bas.');
  });
  document.addEventListener('keydown', event => {
    if (event.target.closest('#pdf-preview')) return;
    if (event.target.closest('input, button, textarea, select, a, [contenteditable]') || event.ctrlKey || event.metaKey || event.altKey || loading || !words.length) return;
    if (event.code === 'Space') { event.preventDefault(); toggle(); }
    if (event.code === 'ArrowLeft') { event.preventDefault(); seek(position - 1); }
    if (event.code === 'ArrowRight') { event.preventDefault(); seek(position + 1); }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && playing) pause(); });
  updateSpeed();
})();
