/* =========================================================
   PDF Toolkit — application logic
   Everything runs in the browser. No file ever leaves the device.
   Libraries (loaded from CDN in index.html):
     - PDF.js  : reading PDFs and drawing pages onto canvases
     - pdf-lib : creating and editing PDF files
     - JSZip   : packing JPG pages into one download
   ========================================================= */
(function () {
  'use strict';

  /* =========================================================
     0. Library setup
     ========================================================= */
  var PDFJS_WORKER_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_SRC;
  }

  function requirePdfJs() {
    if (!window.pdfjsLib) {
      throw new Error('The PDF reader library did not load. Check your internet connection and reload the page.');
    }
    return window.pdfjsLib;
  }
  function requirePdfLib() {
    if (!window.PDFLib) {
      throw new Error('The PDF editing library did not load. Check your internet connection and reload the page.');
    }
    return window.PDFLib;
  }
  function requireJSZip() {
    if (!window.JSZip) {
      throw new Error('The ZIP library did not load. Check your internet connection and reload the page.');
    }
    return window.JSZip;
  }

  /* =========================================================
     1. Small helpers
     ========================================================= */
  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function icon(name, extraClass) {
    return '<svg class="icon' + (extraClass ? ' ' + extraClass : '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }

  // Escape text before putting it inside HTML so file names cannot break the page.
  function esc(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 0) return '0 B';
    if (bytes < 1024) return bytes + ' B';
    var units = ['KB', 'MB', 'GB'];
    var value = bytes / 1024;
    var unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit++;
    }
    return (value >= 100 ? value.toFixed(0) : value.toFixed(1)) + ' ' + units[unit];
  }

  function plural(count, word) {
    return count + ' ' + word + (count === 1 ? '' : 's');
  }

  function baseName(name) {
    var base = String(name || 'document').replace(/\.[^.]+$/, '');
    return base || 'document';
  }

  // Turns any angle (including negatives) into 0, 90, 180 or 270.
  function normalizeAngle(angle) {
    return ((Number(angle) % 360) + 360) % 360;
  }

  var idCounter = 0;
  function uid() {
    idCounter += 1;
    return 'f' + idCounter + '-' + Date.now().toString(36);
  }

  function nextFrame() {
    return new Promise(function (resolve) { window.setTimeout(resolve, 0); });
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  /* =========================================================
     2. Tool configuration
     Each tool only changes labels and options; the runner functions below do the work.
     ========================================================= */
  var TOOLS = {
    merge: {
      name: 'Merge PDF',
      title: 'Merge PDF files',
      desc: 'Combine two or more PDFs into one document. Add your files, put them in the right order, then download the result.',
      icon: 'merge',
      kind: 'pdf',
      accept: '.pdf,application/pdf',
      multiple: true,
      options: null,
      emptyTitle: 'Drag and drop your PDFs here',
      emptyHint: 'Choose two or more PDF files, or drop them here from your file manager.',
      selectLabel: 'Select PDF files',
      addLabel: 'Add more PDFs',
      runLabel: 'Merge PDFs'
    },
    split: {
      name: 'Split PDF',
      title: 'Split a PDF',
      desc: 'Choose the pages you want and save them as a new PDF. Enter single pages or ranges such as 1-3, 5, 7.',
      icon: 'split',
      kind: 'pdf',
      accept: '.pdf,application/pdf',
      multiple: false,
      options: 'range',
      emptyTitle: 'Drag and drop a PDF here',
      emptyHint: 'Choose one PDF file to pick pages from.',
      selectLabel: 'Select PDF',
      replaceLabel: 'Choose another PDF',
      runLabel: 'Extract pages'
    },
    compress: {
      name: 'Compress PDF',
      title: 'Compress a PDF',
      desc: 'Make a PDF smaller by saving each page as an image. Choose a quality, then compare the before and after sizes.',
      icon: 'compress',
      kind: 'pdf',
      accept: '.pdf,application/pdf',
      multiple: false,
      options: 'quality',
      emptyTitle: 'Drag and drop a PDF here',
      emptyHint: 'Choose one PDF file to compress.',
      selectLabel: 'Select PDF',
      replaceLabel: 'Choose another PDF',
      runLabel: 'Compress PDF'
    },
    pdfToJpg: {
      name: 'PDF to JPG',
      title: 'PDF to JPG',
      desc: 'Save every page as a JPG image. Preview the pages, download them one by one, or get them all in a single ZIP file.',
      icon: 'image',
      kind: 'pdf',
      accept: '.pdf,application/pdf',
      multiple: false,
      options: 'jpg',
      emptyTitle: 'Drag and drop a PDF here',
      emptyHint: 'Choose one PDF file to turn its pages into JPG images.',
      selectLabel: 'Select PDF',
      replaceLabel: 'Choose another PDF',
      runLabel: 'Convert to JPG'
    },
    jpgToPdf: {
      name: 'JPG to PDF',
      title: 'JPG to PDF',
      desc: 'Turn JPG photos into a single PDF. Add your images, put them in order, and each page will match the shape of its image.',
      icon: 'images',
      kind: 'jpg',
      accept: '.jpg,.jpeg,image/jpeg',
      multiple: true,
      options: null,
      emptyTitle: 'Drag and drop your JPG images here',
      emptyHint: 'Choose one or more JPG or JPEG images.',
      selectLabel: 'Select JPG images',
      addLabel: 'Add more JPGs',
      runLabel: 'Create PDF'
    },
    rotate: {
      name: 'Rotate PDF',
      title: 'Rotate PDF pages',
      desc: 'Turn pages the right way up. Select pages to rotate them together, or rotate a single page, then save the corrected PDF.',
      icon: 'rotate',
      kind: 'pdf',
      accept: '.pdf,application/pdf',
      multiple: false,
      options: 'rotate',
      emptyTitle: 'Drag and drop a PDF here',
      emptyHint: 'Choose one PDF file to rotate its pages.',
      selectLabel: 'Select PDF',
      replaceLabel: 'Choose another PDF',
      runLabel: 'Rotate PDF'
    }
  };

  var CHOOSER_ORDER = ['merge', 'split', 'compress', 'pdfToJpg', 'rotate'];
  var CHOOSER_BLURBS = {
    merge: 'Combine with other PDFs',
    split: 'Pick the pages to keep',
    compress: 'Shrink it by saving pages as images',
    pdfToJpg: 'Save each page as a JPG',
    rotate: 'Turn pages 90 degrees'
  };

  /* =========================================================
     3. DOM references
     ========================================================= */
  var dom = {
    homeView: $('#homeView'),
    toolView: $('#toolView'),
    toolPanel: $('#toolPanel'),
    toolIcon: $('#toolIcon'),
    toolTitle: $('#toolTitle'),
    toolDesc: $('#toolDesc'),
    toolDropzone: $('#toolDropzone'),
    toolDropTitle: $('#toolDropTitle'),
    toolDropHint: $('#toolDropHint'),
    toolSelectBtn: $('#toolSelectBtn'),
    toolFileInput: $('#toolFileInput'),
    fileArea: $('#fileArea'),
    fileAreaTitle: $('#fileAreaTitle'),
    fileCount: $('#fileCount'),
    fileList: $('#fileList'),
    optionsArea: $('#optionsArea'),
    toolAlert: $('#toolAlert'),
    toolProgress: $('#toolProgress'),
    toolProgressText: $('#toolProgressText'),
    toolActions: $('#toolActions'),
    toolRunBtn: $('#toolRunBtn'),
    toolResetBtn: $('#toolResetBtn'),
    toolResult: $('#toolResult'),
    heroDropzone: $('#heroDropzone'),
    heroSelectBtn: $('#heroSelectBtn'),
    heroFileInput: $('#heroFileInput'),
    toast: $('#toast'),
    modal: $('#modal'),
    modalTitle: $('#modalTitle'),
    modalBody: $('#modalBody'),
    modalClose: $('#modalClose'),
    navToggle: $('#navToggle'),
    primaryNav: $('#primaryNav')
  };

  /* =========================================================
     4. App state
     ========================================================= */
  function freshRotate() {
    return {
      ready: false,
      base: [],      // rotation each page already has in the file
      delta: [],     // rotation added by the user (multiples of 90)
      selected: new Set(),
      tokens: {},    // used to ignore stale preview renders
      tasks: {},     // running PDF.js render tasks, so they can be cancelled
      canvases: []
    };
  }

  function emptyState(tool) {
    return {
      tool: tool || null,
      files: [],
      busy: false,
      result: null,
      rangeValue: '',
      quality: 70,
      jpgScale: 2,
      pdfDoc: null,        // PDF.js document kept open for Rotate previews
      rotate: freshRotate(),
      objectUrls: [],      // preview images to revoke later
      pendingFiles: null   // files waiting in the homepage tool chooser
    };
  }

  var state = emptyState(null);
  var lastFocus = null;

  /* =========================================================
     5. Messages, progress and busy state
     ========================================================= */
  var toastTimer = null;

  function showToast(message, type) {
    dom.toast.textContent = message;
    dom.toast.className = 'toast show' + (type ? ' ' + type : '');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      dom.toast.className = 'toast';
    }, 5000);
  }

  function hideToast() {
    window.clearTimeout(toastTimer);
    dom.toast.className = 'toast';
    dom.toast.textContent = '';
  }

  function showAlert(message, type) {
    var kind = type || 'error';
    dom.toolAlert.className = 'tool-alert ' + kind;
    dom.toolAlert.innerHTML = icon(kind === 'success' ? 'check-circle' : 'alert') + '<span>' + esc(message) + '</span>';
    dom.toolAlert.hidden = false;
  }

  function hideAlert() {
    dom.toolAlert.hidden = true;
    dom.toolAlert.innerHTML = '';
  }

  function showProgress(message) {
    dom.toolProgressText.textContent = message || 'Working…';
    dom.toolProgress.hidden = false;
  }

  function updateProgress(message) {
    dom.toolProgressText.textContent = message;
  }

  function hideProgress() {
    dom.toolProgress.hidden = true;
  }

  // While busy, every control that could change the input is disabled. This also stops double-submits.
  function setBusy(busy) {
    state.busy = busy;
    dom.toolView.setAttribute('aria-busy', busy ? 'true' : 'false');
    dom.toolSelectBtn.disabled = busy;
    dom.toolRunBtn.disabled = busy;
    dom.toolResetBtn.disabled = busy;
    dom.toolFileInput.disabled = busy;

    var controls = dom.toolPanel.querySelectorAll('#fileList button, #optionsArea button, #optionsArea input, #optionsArea select');
    Array.prototype.forEach.call(controls, function (el) { el.disabled = busy; });

    if (!busy) {
      renderFiles();
      if (state.tool === 'rotate') refreshRotateControls();
    }
  }

  /* =========================================================
     6. Validation, inspection and friendly errors
     ========================================================= */
  async function hasPdfHeader(file) {
    if (file.size < 5) return false;
    var head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
    var text = '';
    for (var i = 0; i < head.length; i++) text += String.fromCharCode(head[i]);
    return text.indexOf('%PDF-') !== -1;
  }

  async function hasJpegHeader(file) {
    if (file.size < 3) return false;
    var head = new Uint8Array(await file.slice(0, 3).arrayBuffer());
    return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  }

  function friendlyPdfError(err) {
    var name = err && err.name;
    if (name === 'PasswordException') return 'This PDF is password-protected. Remove the password and try again.';
    if (name === 'InvalidPDFException') return 'This file is damaged or is not a real PDF.';
    if (name === 'MissingPDFException') return 'The PDF could not be found.';
    if (name === 'UnexpectedResponseException') return 'The PDF could not be read.';
    return 'This PDF could not be opened. It may be damaged or password-protected.';
  }

  function friendlyPdfLibError(err) {
    var msg = String((err && err.message) || '');
    if (/encrypt|password/i.test(msg)) return 'This PDF is password-protected. Remove the password and try again.';
    if (/parse|header|xref|trailer|object|offset|invalid/i.test(msg)) return 'This file is damaged or is not a real PDF.';
    return 'The PDF could not be read. It may be damaged or password-protected.';
  }

  // Turns the most common library errors into plain-language messages.
  function describeError(err) {
    var msg = String((err && err.message) || err || '').trim();
    if (!msg) return 'Something went wrong. Please try again.';
    if (/did not load/i.test(msg)) return msg;
    if (/damaged|not a real PDF|InvalidPDF|Failed to parse|No PDF header|Invalid PDF structure/i.test(msg)) {
      return /damaged|not a real PDF/i.test(msg) ? msg : 'This file appears to be damaged or is not a real PDF.';
    }
    if (/encrypt|password/i.test(msg)) return 'This PDF is password-protected. Remove the password and try again.';
    if (/memory|allocation|out of memory/i.test(msg)) {
      return 'Your browser ran out of memory while processing this file. Try a smaller file, or close other tabs and try again.';
    }
    return msg;
  }

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('The image could not be read. It may be damaged.'));
      };
      img.src = url;
    });
  }

  // Reads basic information about a file and rejects anything that is not what the tool expects.
  async function inspectFile(file, kind, toolId) {
    if (kind === 'jpg') {
      if (!(await hasJpegHeader(file))) throw new Error('This is not a JPG image. Only .jpg and .jpeg files work here.');
      var img = await loadImage(file);
      if (!img.naturalWidth || !img.naturalHeight) throw new Error('The image could not be read. It may be damaged.');
      return { kind: 'jpg', width: img.naturalWidth, height: img.naturalHeight };
    }

    if (!(await hasPdfHeader(file))) throw new Error('This is not a PDF file.');
    var pdfjs = requirePdfJs();
    var doc;
    try {
      doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    } catch (err) {
      throw new Error(friendlyPdfError(err));
    }
    var pages = doc.numPages;
    if (toolId === 'rotate') return { kind: 'pdf', pages: pages, pdfDoc: doc };
    try { doc.destroy(); } catch (e) { /* nothing to clean up */ }
    return { kind: 'pdf', pages: pages };
  }

  async function openPdfDocument(file) {
    var pdfjs = requirePdfJs();
    try {
      return await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    } catch (err) {
      throw new Error(friendlyPdfError(err));
    }
  }

  /* =========================================================
     7. Canvas helpers
     ========================================================= */
  async function renderPdfPage(page, scale, rotation) {
    var options = { scale: scale };
    if (typeof rotation === 'number') options.rotation = rotation;
    var viewport = page.getViewport(options);
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    var ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Your browser could not prepare a canvas for rendering.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: viewport }).promise;
    return canvas;
  }

  function canvasToJpegBlob(canvas, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob);
        else reject(new Error('The image could not be created. It may be too large for this browser.'));
      }, 'image/jpeg', quality);
    });
  }

  function releaseCanvas(canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }

  /* =========================================================
     8. Tool shell: options, file list and previews
     ========================================================= */
  function buildOptions(toolId) {
    var area = dom.optionsArea;
    area.innerHTML = '';

    if (toolId === 'split') {
      area.innerHTML =
        '<div class="field">' +
          '<label class="field-label" for="pageRange">Pages to extract</label>' +
          '<input class="text-input" id="pageRange" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" ' +
            'placeholder="e.g. 1-3, 5, 7" value="' + esc(state.rangeValue) + '" aria-describedby="pageRangeHelp">' +
          '<p class="field-help" id="pageRangeHelp">Use single pages or ranges, separated by commas, for example ' +
            '<code>1-3, 5, 7</code>. <span id="pageCountSlot"></span></p>' +
        '</div>';
    } else if (toolId === 'compress') {
      area.innerHTML =
        '<div class="field">' +
          '<label class="field-label" for="qualityRange">Image quality</label>' +
          '<div class="range-row">' +
            '<input id="qualityRange" type="range" min="30" max="100" step="5" value="' + state.quality + '" aria-describedby="qualityHelp">' +
            '<output class="range-value" id="qualityValue" for="qualityRange">' + state.quality + '%</output>' +
          '</div>' +
          '<p class="field-help" id="qualityHelp">Lower quality gives a smaller file. 70% is a good starting point for most documents.</p>' +
        '</div>' +
        '<div class="notice notice-warn" role="note">' + icon('alert') +
          '<div><strong>Pages are turned into images.</strong> Compress PDF renders every page as a JPEG picture. ' +
          'Selectable and searchable text, links, form fields, bookmarks and annotations are lost, and lower quality ' +
          'settings can make text look soft. Keep your original if you need those features.</div>' +
        '</div>';
    } else if (toolId === 'pdfToJpg') {
      area.innerHTML =
        '<div class="field">' +
          '<label class="field-label" for="jpgResolution">Image resolution</label>' +
          '<select class="select-input" id="jpgResolution" aria-describedby="jpgHelp">' +
            '<option value="1"' + (state.jpgScale === 1 ? ' selected' : '') + '>Standard — 72 DPI (smallest files)</option>' +
            '<option value="2"' + (state.jpgScale === 2 ? ' selected' : '') + '>High — 144 DPI (recommended)</option>' +
            '<option value="3"' + (state.jpgScale === 3 ? ' selected' : '') + '>Maximum — 216 DPI (largest, sharpest)</option>' +
          '</select>' +
          '<p class="field-help" id="jpgHelp">Each page is saved as a separate JPG. Higher resolutions give sharper images, ' +
          'but take longer and produce bigger files.</p>' +
        '</div>';
    } else if (toolId === 'jpgToPdf') {
      area.innerHTML =
        '<p class="tool-hint">Each page is sized to match its image, so photos keep their shape. Pages are joined in the ' +
        'order shown above. <span id="jpgCountNote"></span></p>';
    } else if (toolId === 'rotate') {
      area.innerHTML = '<div class="rotate-area" id="rotateArea"></div>';
    }
  }

  function fileItemHtml(file, index, cfg) {
    var isJpg = file.kind === 'jpg';
    var sub = formatBytes(file.size) + (isJpg
      ? ' · ' + file.width + ' × ' + file.height + ' px'
      : ' · ' + plural(file.pages, 'page'));

    var controls = '';
    if (cfg.multiple) {
      controls += '<button type="button" class="icon-btn" data-action="up" data-id="' + file.id + '" aria-label="Move ' +
        esc(file.name) + ' up" title="Move up"' + (index === 0 ? ' disabled' : '') + '>' + icon('arrow-up') + '</button>';
      controls += '<button type="button" class="icon-btn" data-action="down" data-id="' + file.id + '" aria-label="Move ' +
        esc(file.name) + ' down" title="Move down"' + (index === state.files.length - 1 ? ' disabled' : '') + '>' +
        icon('arrow-down') + '</button>';
    }
    controls += '<button type="button" class="icon-btn danger" data-action="remove" data-id="' + file.id +
      '" aria-label="Remove ' + esc(file.name) + '" title="Remove">' + icon('close') + '</button>';

    return '<li class="file-item">' +
      '<span class="file-badge' + (isJpg ? ' jpg' : '') + '" aria-hidden="true">' + (isJpg ? 'JPG' : 'PDF') + '</span>' +
      '<span class="file-meta">' +
        '<span class="file-name" title="' + esc(file.name) + '">' + esc(file.name) + '</span>' +
        '<span class="file-sub">' + esc(sub) + '</span>' +
      '</span>' +
      '<span class="file-controls">' + controls + '</span>' +
    '</li>';
  }

  function renderFiles() {
    if (!state.tool) return;
    var cfg = TOOLS[state.tool];
    var files = state.files;
    var has = files.length > 0;

    dom.fileArea.hidden = !has;
    dom.fileAreaTitle.textContent = cfg.multiple ? 'Selected files' : 'Selected file';
    dom.fileCount.textContent = has ? plural(files.length, 'file') : '';
    dom.fileList.innerHTML = files.map(function (file, index) {
      return fileItemHtml(file, index, cfg);
    }).join('');

    if (has) {
      dom.toolDropzone.classList.add('compact');
      if (cfg.multiple) {
        dom.toolDropTitle.textContent = 'Add more files';
        dom.toolDropHint.textContent = 'Drop more here, or use the button below. Use the arrows to change the order.';
        dom.toolSelectBtn.textContent = cfg.addLabel;
      } else {
        dom.toolDropTitle.textContent = 'Replace this file';
        dom.toolDropHint.textContent = 'Drop a new file here or use the button below. The current file will be replaced.';
        dom.toolSelectBtn.textContent = cfg.replaceLabel;
      }
    } else {
      dom.toolDropzone.classList.remove('compact');
      dom.toolDropTitle.textContent = cfg.emptyTitle;
      dom.toolDropHint.textContent = cfg.emptyHint;
      dom.toolSelectBtn.textContent = cfg.selectLabel;
    }

    dom.toolActions.hidden = !has;
    dom.toolRunBtn.textContent = cfg.runLabel;
    dom.toolRunBtn.disabled = state.busy;

    var slot = document.getElementById('pageCountSlot');
    if (slot) {
      var first = files[0];
      slot.textContent = first && first.kind === 'pdf' ? 'This PDF has ' + plural(first.pages, 'page') + '.' : '';
    }
    var jpgNote = document.getElementById('jpgCountNote');
    if (jpgNote) jpgNote.textContent = has ? plural(files.length, 'image') + ' ready.' : '';
  }

  // ----- Rotate tool previews -----
  function buildRotateArea(pageCount) {
    var cards = '';
    for (var i = 0; i < pageCount; i++) {
      cards += '<div class="page-card" data-card="' + i + '">' +
        '<div class="page-thumb"><canvas data-thumb="' + i + '" aria-label="Preview of page ' + (i + 1) + '"></canvas></div>' +
        '<div class="page-card-row">' +
          '<label class="check-label"><input type="checkbox" data-page-select="' + i + '" aria-label="Select page ' + (i + 1) + '">' +
          '<span>Page ' + (i + 1) + '</span></label>' +
          '<span class="page-angle" data-page-angle="' + i + '">0°</span>' +
        '</div>' +
        '<div class="page-card-row page-card-actions">' +
          '<button type="button" class="icon-btn" data-page-rotate="left" data-index="' + i + '" ' +
            'aria-label="Rotate page ' + (i + 1) + ' counter-clockwise" title="Rotate left" disabled>' + icon('rotate', 'flip') + '</button>' +
          '<button type="button" class="icon-btn" data-page-rotate="right" data-index="' + i + '" ' +
            'aria-label="Rotate page ' + (i + 1) + ' clockwise" title="Rotate right" disabled>' + icon('rotate') + '</button>' +
        '</div>' +
      '</div>';
    }

    dom.optionsArea.innerHTML =
      '<div class="rotate-area">' +
        '<div class="rotate-toolbar">' +
          '<label class="check-label"><input type="checkbox" id="rotateSelectAll" disabled><span>Select all pages</span></label>' +
          '<div class="rotate-bulk">' +
            '<button type="button" class="btn btn-ghost btn-sm" data-rotate-bulk="left" disabled>' + icon('rotate', 'flip') + ' Rotate left</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-rotate-bulk="right" disabled>' + icon('rotate') + ' Rotate right</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-rotate-bulk="reset" disabled>Reset</button>' +
          '</div>' +
          '<span class="rotate-count" id="rotateCount" aria-live="polite">0 selected</span>' +
        '</div>' +
        '<p class="field-help">Tick pages to rotate several together, or use the arrows on a single page. ' +
          'Changes are applied when you click <strong>Rotate PDF</strong>.</p>' +
        '<div class="rotate-grid" id="rotateGrid">' + cards + '</div>' +
        '<p class="rotate-loading" id="rotateLoading"><span class="spinner" aria-hidden="true"></span>' +
          '<span>Drawing page previews…</span></p>' +
      '</div>';

    state.rotate.canvases = Array.prototype.slice.call(dom.optionsArea.querySelectorAll('canvas[data-thumb]'));
  }

  function updatePageAngle(index) {
    var r = state.rotate;
    if (!r || r.base[index] === null || r.base[index] === undefined) return;
    var total = normalizeAngle(r.base[index] + (r.delta[index] || 0));
    var angleEl = dom.optionsArea.querySelector('[data-page-angle="' + index + '"]');
    if (!angleEl) return;
    angleEl.textContent = total + '°';
    angleEl.classList.toggle('is-rotated', normalizeAngle(r.delta[index] || 0) !== 0);
  }

  function refreshRotateControls() {
    if (state.tool !== 'rotate') return;
    var r = state.rotate;
    var grid = document.getElementById('rotateGrid');
    if (!grid) return;

    var total = r.delta.length;
    var selected = 0;
    for (var i = 0; i < total; i++) {
      var isSelected = r.selected.has(i);
      if (isSelected) selected++;
      var card = grid.querySelector('[data-card="' + i + '"]');
      var checkbox = grid.querySelector('input[data-page-select="' + i + '"]');
      if (card) card.classList.toggle('selected', isSelected);
      if (checkbox) {
        checkbox.checked = isSelected;
        checkbox.disabled = !r.ready || state.busy;
      }
      updatePageAngle(i);
    }

    var selectAll = document.getElementById('rotateSelectAll');
    if (selectAll) {
      selectAll.checked = total > 0 && selected === total;
      selectAll.indeterminate = selected > 0 && selected < total;
      selectAll.disabled = !r.ready || state.busy;
    }
    var count = document.getElementById('rotateCount');
    if (count) count.textContent = selected + ' selected';

    Array.prototype.forEach.call(dom.optionsArea.querySelectorAll('[data-rotate-bulk]'), function (btn) {
      btn.disabled = selected === 0 || !r.ready || state.busy;
    });
    Array.prototype.forEach.call(dom.optionsArea.querySelectorAll('[data-page-rotate]'), function (btn) {
      btn.disabled = !r.ready || state.busy;
    });

    var loading = document.getElementById('rotateLoading');
    if (loading) loading.hidden = r.ready;
  }

  async function renderRotateThumb(session, r, index) {
    var doc = session.pdfDoc;
    var canvas = r.canvases[index];
    if (!doc || !canvas) return;

    var token = (r.tokens[index] || 0) + 1;
    r.tokens[index] = token;
    if (r.tasks[index]) {
      try { r.tasks[index].cancel(); } catch (e) { /* already finished */ }
      r.tasks[index] = null;
    }

    var page = await doc.getPage(index + 1);
    if (state !== session || session.rotate !== r || r.tokens[index] !== token) return;

    if (r.base[index] === null || r.base[index] === undefined) {
      r.base[index] = normalizeAngle(page.rotate || 0);
      updatePageAngle(index);
    }

    var rotation = normalizeAngle((r.base[index] || 0) + (r.delta[index] || 0));
    var unit = page.getViewport({ scale: 1, rotation: rotation });
    var scale = Math.min(190 / unit.width, 230 / unit.height, 2.5);
    var viewport = page.getViewport({ scale: scale, rotation: rotation });

    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    var ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Your browser could not prepare a canvas for the preview.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    var task = page.render({ canvasContext: ctx, viewport: viewport });
    r.tasks[index] = task;
    try {
      await task.promise;
    } catch (err) {
      // A cancelled render is normal when the user rotates a page quickly.
    }
    if (r.tokens[index] === token) r.tasks[index] = null;
  }

  async function setupRotate() {
    var session = state;
    if (!session || session.tool !== 'rotate') return;
    var item = session.files[0];
    var doc = session.pdfDoc;
    if (!item || !doc) return;

    var r = freshRotate();
    session.rotate = r;
    r.base = new Array(item.pages).fill(null);
    r.delta = new Array(item.pages).fill(0);

    buildRotateArea(item.pages);
    r.canvases = Array.prototype.slice.call(dom.optionsArea.querySelectorAll('canvas[data-thumb]'));
    refreshRotateControls();

    for (var i = 0; i < item.pages; i++) {
      if (state !== session || session.rotate !== r) return;
      try {
        await renderRotateThumb(session, r, i);
      } catch (err) {
        if (state !== session || session.rotate !== r) return;
        showAlert('A page preview could not be drawn: ' + describeError(err), 'error');
        break;
      }
    }

    if (state !== session || session.rotate !== r) return;
    r.ready = true;
    refreshRotateControls();
  }

  function selectAllPages(checked) {
    var r = state.rotate;
    if (!r.ready) return;
    for (var i = 0; i < r.delta.length; i++) {
      if (checked) r.selected.add(i);
      else r.selected.delete(i);
    }
    refreshRotateControls();
  }

  function setPageSelected(index, checked) {
    var r = state.rotate;
    if (!r.ready) return;
    if (checked) r.selected.add(index);
    else r.selected.delete(index);
    refreshRotateControls();
  }

  function rotatePage(index, step) {
    var r = state.rotate;
    if (!r.ready || state.busy) return;
    r.delta[index] = (r.delta[index] || 0) + step;
    clearResult();
    updatePageAngle(index);
    renderRotateThumb(state, r, index).catch(function () { /* handled by the preview renderer */ });
  }

  function bulkRotate(action) {
    var r = state.rotate;
    if (!r.ready || !r.selected.size || state.busy) return;
    var indices = Array.from(r.selected);
    var step = action === 'left' ? -90 : 90;

    indices.forEach(function (index) {
      if (action === 'reset') r.delta[index] = 0;
      else r.delta[index] = (r.delta[index] || 0) + step;
    });

    clearResult();
    indices.forEach(function (index) {
      updatePageAngle(index);
      renderRotateThumb(state, r, index).catch(function () {});
    });
    refreshRotateControls();
  }

  /* =========================================================
     9. Result rendering
     ========================================================= */
  function clearResult() {
    if (state.objectUrls.length) {
      state.objectUrls.forEach(function (url) { URL.revokeObjectURL(url); });
      state.objectUrls = [];
    }
    state.result = null;
    dom.toolResult.hidden = true;
    dom.toolResult.innerHTML = '';
  }

  function clearToolOutput() {
    hideAlert();
    clearResult();
  }

  function showSimpleResult(blob, filename, extraHtml, title) {
    state.result = { blob: blob, filename: filename };
    dom.toolResult.innerHTML =
      '<div class="result-card">' +
        '<span class="result-icon">' + icon('check-circle') + '</span>' +
        '<div class="result-info">' +
          '<h3 class="result-title">' + esc(title || 'Your file is ready') + '</h3>' +
          '<p class="result-meta">' + esc(filename) + ' · ' + formatBytes(blob.size) + '</p>' +
          (extraHtml || '') +
        '</div>' +
        '<button class="btn btn-primary" type="button" data-download>' + icon('download') + ' Download</button>' +
      '</div>';
    dom.toolResult.hidden = false;
  }

  function renderJpgResult(myState, pages, zipBlob, zipName) {
    myState.result = { pages: pages, zipBlob: zipBlob, zipName: zipName };
    var count = pages.length;
    var items = pages.map(function (page, index) {
      return '<figure class="jpg-item">' +
        '<img src="' + page.url + '" alt="Preview of page ' + (index + 1) + '" loading="lazy">' +
        '<figcaption class="jpg-meta"><span>Page ' + (index + 1) + '</span>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-jpg-index="' + index + '">' + icon('download') + ' JPG</button>' +
        '</figcaption>' +
      '</figure>';
    }).join('');

    dom.toolResult.innerHTML =
      '<div class="result-card result-card-stack">' +
        '<div class="result-head">' +
          '<span class="result-icon">' + icon('check-circle') + '</span>' +
          '<div class="result-info">' +
            '<h3 class="result-title">' + count + ' JPG ' + (count === 1 ? 'image is' : 'images are') + ' ready</h3>' +
            '<p class="result-meta">' + plural(count, 'page') + ' converted. Click a page to download it, ' +
              'or use the ZIP for everything at once.</p>' +
          '</div>' +
        '</div>' +
        '<div class="jpg-grid">' + items + '</div>' +
        '<div class="result-actions">' +
          '<button class="btn btn-primary" type="button" data-zip>' + icon('download') + ' Download all (ZIP)</button>' +
          '<span class="result-meta">ZIP · ' + formatBytes(zipBlob.size) + '</span>' +
        '</div>' +
      '</div>';
    dom.toolResult.hidden = false;
  }

  /* =========================================================
     10. Adding, removing and reordering files
     ========================================================= */
  function cleanupSingleFileResources(session) {
    Object.keys(session.rotate.tasks || {}).forEach(function (key) {
      try { session.rotate.tasks[key].cancel(); } catch (e) { /* already finished */ }
    });
    session.rotate = freshRotate();
    if (session.pdfDoc) {
      var doc = session.pdfDoc;
      session.pdfDoc = null;
      try {
        var destroying = doc.destroy();
        if (destroying && destroying.catch) destroying.catch(function () {});
      } catch (e) { /* already destroyed */ }
    }
    if (session.objectUrls.length) {
      session.objectUrls.forEach(function (url) { URL.revokeObjectURL(url); });
      session.objectUrls = [];
    }
    session.result = null;
  }

  async function addFiles(fileList) {
    if (!state.tool || state.busy) return;
    var cfg = TOOLS[state.tool];
    var provided = Array.prototype.slice.call(fileList || []);
    if (!provided.length) return;

    var session = state;
    var ignored = !cfg.multiple && provided.length > 1;
    var incoming = cfg.multiple ? provided : [provided[0]];

    clearToolOutput();

    var accepted = [];
    var errors = [];
    for (var i = 0; i < incoming.length; i++) {
      var file = incoming[i];
      if (state !== session) return;
      try {
        var info = await inspectFile(file, cfg.kind, session.tool);
        if (state !== session) return;
        accepted.push({
          id: uid(),
          file: file,
          name: file.name || 'file',
          size: file.size,
          kind: cfg.kind,
          pages: info.pages || 0,
          width: info.width || 0,
          height: info.height || 0,
          pdfDoc: info.pdfDoc || null
        });
      } catch (err) {
        errors.push((file.name || 'This file') + ': ' + (err.message || 'it could not be read.'));
      }
    }
    if (state !== session) return;
    if (ignored) errors.push('Only one file can be used here, so the first file was loaded.');
    if (!accepted.length) {
      showAlert(errors.join(' '), 'error');
      return;
    }

    if (!cfg.multiple) {
      var item = accepted[0];
      cleanupSingleFileResources(session);
      session.files = [item];
      if (session.tool === 'rotate') {
        session.pdfDoc = item.pdfDoc || null;
        buildOptions('rotate');
      }
    } else {
      Array.prototype.push.apply(session.files, accepted);
    }

    renderFiles();
    if (errors.length) showAlert(errors.join(' '), 'error');
    else hideAlert();

    if (session.tool === 'rotate') await setupRotate();
  }

  function removeFile(index) {
    if (state.busy) return;
    var cfg = TOOLS[state.tool];
    if (!state.files[index]) return;
    state.files.splice(index, 1);
    clearToolOutput();
    if (!cfg.multiple) {
      cleanupSingleFileResources(state);
      if (cfg.options === 'rotate') buildOptions('rotate');
    }
    renderFiles();
  }

  function moveFile(index, direction) {
    if (state.busy) return;
    var target = index + direction;
    if (target < 0 || target >= state.files.length) return;
    var temp = state.files[index];
    state.files[index] = state.files[target];
    state.files[target] = temp;
    clearResult();
    renderFiles();
  }

  function startOver() {
    if (state.busy || !state.tool) return;
    var toolId = state.tool;
    cleanupTool();
    state = emptyState(toolId);
    dom.toolFileInput.value = '';
    dom.toolFileInput.disabled = false;
    dom.toolProgress.hidden = true;
    dom.toolResult.hidden = true;
    dom.toolResult.innerHTML = '';
    dom.toolAlert.hidden = true;
    dom.toolAlert.innerHTML = '';
    dom.toolView.setAttribute('aria-busy', 'false');
    buildOptions(toolId);
    renderFiles();
  }

  /* =========================================================
     11. Page range parser (Split PDF)
     Accepts "1-3, 5, 7". Returns zero-based page indexes in the order given.
     ========================================================= */
  function parsePageRanges(input, pageCount) {
    var text = String(input || '').trim();
    if (!text) throw new Error('Enter the pages you want, for example 1-3, 5, 7.');

    var parts = text.split(',');
    var pages = [];
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i].trim();
      if (!part) throw new Error('There is an empty entry in the page list. Use commas like 1-3, 5, 7.');
      var range = /^(\d+)\s*-\s*(\d+)$/.exec(part);
      if (range) {
        var from = parseInt(range[1], 10);
        var to = parseInt(range[2], 10);
        if (from < 1 || to < 1) throw new Error('Page numbers start at 1. Enter something like 1-3, 5, 7.');
        if (from > to) throw new Error('The range "' + part + '" is backwards. Use the smaller number first, like 3-5.');
        if (to > pageCount) {
          throw new Error('Page ' + to + ' does not exist. This PDF has ' + plural(pageCount, 'page') + '.');
        }
        for (var p = from; p <= to; p++) pages.push(p - 1);
      } else if (/^\d+$/.test(part)) {
        var single = parseInt(part, 10);
        if (single < 1) throw new Error('Page numbers start at 1. Enter something like 1-3, 5, 7.');
        if (single > pageCount) {
          throw new Error('Page ' + single + ' does not exist. This PDF has ' + plural(pageCount, 'page') + '.');
        }
        pages.push(single - 1);
      } else {
        throw new Error('"' + part + '" is not a page number or range. Use numbers like 1-3, 5, 7.');
      }
    }
    return pages;
  }


  /* =========================================================
     12. Tool runners
     Each runner receives the state it started with and throws an Error with
     a user-friendly message when something is wrong.
     ========================================================= */

  // ----- Merge PDF -----
  async function runMerge(myState) {
    if (myState.files.length < 2) {
      throw new Error('Add at least two PDFs to merge. Use the button above to add another file.');
    }
    var pdfLib = requirePdfLib();
    var total = myState.files.length;
    var out = await pdfLib.PDFDocument.create();

    for (var i = 0; i < total; i++) {
      if (state !== myState) return;
      var item = myState.files[i];
      updateProgress('Merging file ' + (i + 1) + ' of ' + total + ': ' + item.name);
      var source;
      try {
        source = await pdfLib.PDFDocument.load(await item.file.arrayBuffer());
      } catch (err) {
        throw new Error(item.name + ': ' + friendlyPdfLibError(err));
      }
      var copied = await out.copyPages(source, source.getPageIndices());
      copied.forEach(function (page) { out.addPage(page); });
      await nextFrame();
    }

    updateProgress('Saving merged PDF…');
    var bytes = await out.save();
    if (state !== myState) return;

    var blob = new Blob([bytes], { type: 'application/pdf' });
    showSimpleResult(blob, 'merged.pdf', '', 'Merged PDF is ready');
  }

  // ----- Split PDF -----
  async function runSplit(myState) {
    var item = myState.files[0];
    if (!item) throw new Error('Add a PDF first.');
    var indexes = parsePageRanges(myState.rangeValue, item.pages);
    var pdfLib = requirePdfLib();

    updateProgress('Reading PDF…');
    var source;
    try {
      source = await pdfLib.PDFDocument.load(await item.file.arrayBuffer());
    } catch (err) {
      throw new Error(friendlyPdfLibError(err));
    }

    var out = await pdfLib.PDFDocument.create();
    for (var i = 0; i < indexes.length; i++) {
      if (state !== myState) return;
      updateProgress('Copying page ' + (i + 1) + ' of ' + indexes.length + '…');
      var copied = await out.copyPages(source, [indexes[i]]);
      out.addPage(copied[0]);
      await nextFrame();
    }

    updateProgress('Saving new PDF…');
    var bytes = await out.save();
    if (state !== myState) return;

    var blob = new Blob([bytes], { type: 'application/pdf' });
    var stats = '<div class="stats"><span class="stat stat-accent">' + plural(indexes.length, 'page') +
      ' kept</span><span class="stat">From ' + plural(item.pages, 'page') + '</span></div>';
    showSimpleResult(blob, baseName(item.name) + '-pages.pdf', stats, 'New PDF is ready');
  }

  // ----- Compress PDF -----
  async function runCompress(myState) {
    var item = myState.files[0];
    if (!item) throw new Error('Add a PDF first.');
    var pdfLib = requirePdfLib();
    var quality = Math.min(1, Math.max(0.3, myState.quality / 100));
    var doc = await openPdfDocument(item.file);

    try {
      var total = doc.numPages;
      var out = await pdfLib.PDFDocument.create();

      for (var pageNumber = 1; pageNumber <= total; pageNumber++) {
        if (state !== myState) return;
        updateProgress('Compressing page ' + pageNumber + ' of ' + total + '…');
        var page = await doc.getPage(pageNumber);
        var size = page.getViewport({ scale: 1 });
        var maxSide = Math.max(size.width, size.height);

        // Draw at roughly 144 DPI, but never create a canvas too large for the browser.
        var scale = Math.min(2, 3000 / maxSide, Math.sqrt(12000000 / (size.width * size.height)));
        var canvas = await renderPdfPage(page, scale);
        var jpeg = await canvasToJpegBlob(canvas, quality);
        releaseCanvas(canvas);

        var image = await out.embedJpg(new Uint8Array(await jpeg.arrayBuffer()));
        var newPage = out.addPage([size.width, size.height]);
        newPage.drawImage(image, { x: 0, y: 0, width: size.width, height: size.height });
        await nextFrame();
      }
      if (state !== myState) return;

      updateProgress('Saving compressed PDF…');
      var bytes = await out.save();
      if (state !== myState) return;

      var blob = new Blob([bytes], { type: 'application/pdf' });
      var original = item.size;
      var percent = (1 - blob.size / original) * 100;
      var label;
      if (Math.abs(percent) < 0.05) label = 'Same size as the original';
      else if (percent > 0) label = percent.toFixed(1) + '% smaller';
      else label = Math.abs(percent).toFixed(1) + '% larger';

      var stats = '<div class="stats">' +
        '<span class="stat">Original ' + formatBytes(original) + '</span>' +
        '<span class="stat">Result ' + formatBytes(blob.size) + '</span>' +
        '<span class="stat' + (percent > 0.05 ? ' stat-accent' : '') + '">' + label + '</span>' +
      '</div>';
      var warning = percent < -0.05
        ? '<p class="result-warning">The result is larger than the original. This can happen when a PDF is already ' +
          'well compressed or contains little imagery. Try a lower quality setting, or keep your original file.</p>'
        : '';
      showSimpleResult(blob, baseName(item.name) + '-compressed.pdf', stats + warning, 'Compressed PDF is ready');
    } finally {
      try { doc.destroy(); } catch (e) { /* already closed */ }
    }
  }

  // ----- PDF to JPG -----
  async function runPdfToJpg(myState) {
    var item = myState.files[0];
    if (!item) throw new Error('Add a PDF first.');
    var ZipLib = requireJSZip();
    var doc = await openPdfDocument(item.file);

    try {
      var total = doc.numPages;
      var pages = [];
      var zip = new ZipLib();
      var base = baseName(item.name);
      var digits = Math.max(2, String(total).length);

      for (var pageNumber = 1; pageNumber <= total; pageNumber++) {
        if (state !== myState) return;
        updateProgress('Converting page ' + pageNumber + ' of ' + total + '…');
        var page = await doc.getPage(pageNumber);
        var size = page.getViewport({ scale: 1 });
        var maxSide = Math.max(size.width, size.height);

        // Chosen resolution, capped so very large pages do not exhaust memory.
        var scale = Math.min(myState.jpgScale, 5000 / maxSide, Math.sqrt(20000000 / (size.width * size.height)));
        var canvas = await renderPdfPage(page, scale);
        var blob = await canvasToJpegBlob(canvas, 0.92);
        releaseCanvas(canvas);

        var number = String(pageNumber).padStart(digits, '0');
        var filename = base + '-page-' + number + '.jpg';
        var url = URL.createObjectURL(blob);
        myState.objectUrls.push(url);
        pages.push({ blob: blob, filename: filename, url: url });
        zip.file(filename, blob);
        await nextFrame();
      }
      if (state !== myState) return;

      updateProgress('Packing ZIP file…');
      var zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      if (state !== myState) return;

      renderJpgResult(myState, pages, zipBlob, base + '-jpg.zip');
    } finally {
      try { doc.destroy(); } catch (e) { /* already closed */ }
    }
  }

  // ----- JPG to PDF -----
  async function runJpgToPdf(myState) {
    if (!myState.files.length) throw new Error('Add at least one JPG image.');
    var pdfLib = requirePdfLib();
    var out = await pdfLib.PDFDocument.create();
    var PT_PER_PX = 0.75; // 96 screen pixels per inch, 72 points per inch
    var total = myState.files.length;

    for (var i = 0; i < total; i++) {
      if (state !== myState) return;
      var item = myState.files[i];
      updateProgress('Adding image ' + (i + 1) + ' of ' + total + ': ' + item.name);

      var image;
      try {
        var img = await loadImage(item.file);
        // Redrawing through a canvas applies EXIF orientation and gives pdf-lib a clean baseline JPEG.
        var canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        var ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        var jpeg = await canvasToJpegBlob(canvas, 0.92);
        releaseCanvas(canvas);
        image = await out.embedJpg(new Uint8Array(await jpeg.arrayBuffer()));
      } catch (err) {
        throw new Error(item.name + ': this image could not be added. Make sure it is a valid JPG.');
      }

      var width = image.width * PT_PER_PX;
      var height = image.height * PT_PER_PX;
      var page = out.addPage([width, height]);
      page.drawImage(image, { x: 0, y: 0, width: width, height: height });
      await nextFrame();
    }

    updateProgress('Saving PDF…');
    var bytes = await out.save();
    if (state !== myState) return;

    var blob = new Blob([bytes], { type: 'application/pdf' });
    var stats = '<div class="stats"><span class="stat stat-accent">' + plural(total, 'page') +
      '</span><span class="stat">Each page sized to its image</span></div>';
    showSimpleResult(blob, baseName(myState.files[0].name) + '-images.pdf', stats, 'PDF is ready');
  }

  // ----- Rotate PDF -----
  async function runRotate(myState) {
    if (!myState.files.length) throw new Error('Add a PDF first.');
    var r = myState.rotate;
    if (!r.ready) throw new Error('Wait for the page previews to finish loading, then try again.');
    var changed = r.delta.filter(function (d) { return normalizeAngle(d) !== 0; }).length;
    if (!changed) throw new Error('No pages have been rotated yet. Use the rotate buttons above, then try again.');

    var pdfLib = requirePdfLib();
    updateProgress('Reading PDF…');
    var doc;
    try {
      doc = await pdfLib.PDFDocument.load(await myState.files[0].file.arrayBuffer());
    } catch (err) {
      throw new Error(friendlyPdfLibError(err));
    }

    var pages = doc.getPages();
    pages.forEach(function (page, index) {
      var delta = r.delta[index] || 0;
      if (normalizeAngle(delta) === 0) return;
      var current = normalizeAngle(page.getRotation().angle);
      page.setRotation(pdfLib.degrees(normalizeAngle(current + delta)));
    });

    updateProgress('Saving rotated PDF…');
    var bytes = await doc.save();
    if (state !== myState) return;

    var blob = new Blob([bytes], { type: 'application/pdf' });
    showSimpleResult(blob, baseName(myState.files[0].name) + '-rotated.pdf',
      '<div class="stats"><span class="stat stat-accent">' + plural(changed, 'page') + ' rotated</span></div>',
      'Rotated PDF is ready');
  }

  var RUNNERS = {
    merge: runMerge,
    split: runSplit,
    compress: runCompress,
    pdfToJpg: runPdfToJpg,
    jpgToPdf: runJpgToPdf,
    rotate: runRotate
  };

  // Shared wrapper: clears old messages, locks the controls, then runs the right tool.
  async function runTool() {
    if (state.busy || !state.tool) return;
    var myState = state;
    hideAlert();
    clearResult();
    showProgress('Starting…');
    setBusy(true);

    try {
      await RUNNERS[myState.tool](myState);
    } catch (err) {
      if (state !== myState) return;
      setBusy(false);
      hideProgress();
      showAlert(describeError(err), 'error');
      return;
    }

    if (state !== myState) return;
    hideProgress();
    setBusy(false);
  }

  /* =========================================================
     13. Tool view, routing and cleanup
     ========================================================= */
  function cleanupTool() {
    var session = state;
    if (!session) return;

    Object.keys(session.rotate.tasks || {}).forEach(function (key) {
      try { session.rotate.tasks[key].cancel(); } catch (e) { /* already finished */ }
    });
    if (session.pdfDoc) {
      var doc = session.pdfDoc;
      session.pdfDoc = null;
      try {
        var destroying = doc.destroy();
        if (destroying && destroying.catch) destroying.catch(function () {});
      } catch (e) { /* already destroyed */ }
    }
    if (session.objectUrls && session.objectUrls.length) {
      session.objectUrls.forEach(function (url) { URL.revokeObjectURL(url); });
      session.objectUrls = [];
    }
  }

  function openTool(toolId, files) {
    if (!TOOLS[toolId]) return;
    hideToast();
    closeModal();
    cleanupTool();

    var cfg = TOOLS[toolId];
    state = emptyState(toolId);

    dom.toolIcon.innerHTML = icon(cfg.icon);
    dom.toolTitle.textContent = cfg.title;
    dom.toolDesc.textContent = cfg.desc;
    dom.toolFileInput.accept = cfg.accept;
    dom.toolFileInput.setAttribute('aria-label', cfg.selectLabel);
    dom.toolFileInput.multiple = !!cfg.multiple;
    dom.toolFileInput.value = '';
    dom.toolFileInput.disabled = false;

    dom.toolAlert.hidden = true;
    dom.toolAlert.innerHTML = '';
    dom.toolResult.hidden = true;
    dom.toolResult.innerHTML = '';
    dom.toolProgress.hidden = true;
    dom.toolView.setAttribute('aria-busy', 'false');

    buildOptions(toolId);
    renderFiles();

    dom.homeView.hidden = true;
    dom.toolView.hidden = false;
    document.title = cfg.name + ' — PDF Toolkit';
    setNavOpen(false);

    // Keep the address bar in sync so the Back button and shared links work.
    if (location.hash !== '#tool-' + toolId) location.hash = '#tool-' + toolId;

    window.scrollTo(0, 0);
    try { dom.toolTitle.focus({ preventScroll: true }); } catch (e) { dom.toolTitle.focus(); }

    if (files && files.length) addFiles(files);
  }

  function goHome() {
    hideToast();
    closeModal();
    cleanupTool();
    state = emptyState(null);
    dom.toolView.hidden = true;
    dom.homeView.hidden = false;
    dom.toolView.setAttribute('aria-busy', 'false');
    document.title = 'PDF Toolkit — Free Online PDF Tools';
    setNavOpen(false);
  }

  function handleRoute() {
    var hash = location.hash || '';
    if (hash.indexOf('#tool-') === 0) {
      var toolId = hash.slice(6);
      if (!TOOLS[toolId]) { goHome(); return; }
      if (state.tool === toolId && !dom.toolView.hidden) return;
      openTool(toolId, null);
      return;
    }

    goHome();
    if (hash && hash !== '#' && hash !== '#home') {
      var target = document.getElementById(hash.slice(1));
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (hash === '#home') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  /* =========================================================
     14. Homepage upload and tool chooser
     ========================================================= */
  function openChooser(file) {
    state.pendingFiles = [file];
    openModal('chooser');
  }

  async function handleHeroFiles(fileList) {
    var provided = Array.prototype.slice.call(fileList || []);
    if (!provided.length) return;

    var valid = [];
    var rejected = [];
    for (var i = 0; i < provided.length; i++) {
      if (await hasPdfHeader(provided[i])) valid.push(provided[i]);
      else rejected.push(provided[i]);
    }

    if (!valid.length) {
      var jpg = rejected.filter(function (file) {
        return /\.(jpe?g)$/i.test(file.name) || /^image\/jpe?g$/i.test(file.type);
      })[0];
      showToast(jpg
        ? '“' + jpg.name + '” is a JPG image, not a PDF. Use the JPG to PDF tool to turn images into a PDF.'
        : 'That is not a PDF. Only PDF files can be opened here.', 'error');
      return;
    }

    if (rejected.length) showToast(plural(rejected.length, 'file') + ' skipped: only PDFs can be opened here.', 'info');

    if (valid.length === 1) {
      openChooser(valid[0]);
    } else {
      openTool('merge', valid);
      showToast(valid.length + ' PDFs loaded. Arrange them in Merge PDF and click Merge PDFs.', 'success');
    }
  }

  /* =========================================================
     15. Modal: About, Contact, Privacy, Terms and the chooser
     ========================================================= */
  function diagnosticsText() {
    return [
      'PDF Toolkit diagnostics',
      'Page: ' + location.href,
      'Browser: ' + navigator.userAgent,
      'Platform: ' + (navigator.platform || 'unknown'),
      'Libraries: PDF.js ' + (window.pdfjsLib ? 'loaded' : 'missing') +
        ', pdf-lib ' + (window.PDFLib ? 'loaded' : 'missing') +
        ', JSZip ' + (window.JSZip ? 'loaded' : 'missing'),
      'Date: ' + new Date().toISOString()
    ].join('\n');
  }

  function buildModal(type) {
    if (type === 'chooser') {
      var file = state.pendingFiles && state.pendingFiles[0];
      if (!file) return null;
      var buttons = CHOOSER_ORDER.map(function (id) {
        var cfg = TOOLS[id];
        return '<button class="chooser-btn" type="button" data-chooser-tool="' + id + '">' +
          '<span class="chooser-icon">' + icon(cfg.icon) + '</span>' +
          '<span>' + esc(cfg.name) + '<small>' + esc(CHOOSER_BLURBS[id]) + '</small></span>' +
        '</button>';
      }).join('');
      return {
        title: 'What would you like to do?',
        html: '<p class="chooser-lead">Pick a tool and this PDF will be loaded straight into it.</p>' +
          '<span class="chooser-file">' + esc(file.name) + '</span>' +
          '<p>JPG to PDF only accepts JPG images, so it is not offered here. You can find it on the homepage.</p>' +
          '<div class="chooser-grid">' + buttons + '</div>'
      };
    }

    if (type === 'about') {
      return {
        title: 'About PDF Toolkit',
        html:
          '<p><strong>PDF Toolkit</strong> is a free set of browser-based utilities for everyday PDF work: merging, ' +
          'splitting, compressing, rotating pages and converting between PDF and JPG images.</p>' +
          '<p>Everything runs inside your browser. When you pick a file, your browser reads it into memory and the tools ' +
          'work on it locally using three open-source libraries:</p>' +
          '<ul>' +
            '<li><strong>PDF.js</strong> (from Mozilla) reads PDFs and draws their pages so they can be previewed or turned into images.</li>' +
            '<li><strong>pdf-lib</strong> creates and edits PDF files, for example when merging, splitting, rotating or rebuilding pages.</li>' +
            '<li><strong>JSZip</strong> bundles the JPG pages into a single ZIP download.</li>' +
          '</ul>' +
          '<p>There is no backend, no account and no database. The site is plain HTML, CSS and JavaScript, so it can be ' +
          'hosted on any static web host, including GitHub Pages and Netlify. Because nothing you select is ever uploaded, ' +
          'your documents stay exactly where they belong: with you.</p>'
      };
    }

    if (type === 'contact') {
      return {
        title: 'Contact',
        html:
          '<p>PDF Toolkit is a static site with no server and no contact form, so it cannot receive messages. That is ' +
          'deliberate: it is how the tools can promise that your files never leave your device.</p>' +
          '<p>For questions, bug reports or feature requests, send a message to the person or team who provided this ' +
          'site to you. The diagnostics below help them reproduce a problem.</p>' +
          '<div class="diag-box" id="diagBox">' + esc(diagnosticsText()) + '</div>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-copy-diagnostics>' + icon('file') + ' Copy diagnostics</button>' +
          '<p class="diag-status" id="diagStatus" role="status" aria-live="polite"></p>' +
          '<p>Privacy questions are answered in the <button type="button" class="link-btn" data-modal="privacy">Privacy Policy</button>.</p>'
      };
    }

    if (type === 'privacy') {
      return {
        title: 'Privacy Policy',
        html:
          '<p class="modal-meta">Last updated: 24 December 2026</p>' +
          '<p>PDF Toolkit is built so that your documents never leave your device. This policy describes what that means in practice.</p>' +
          '<h3>Your files</h3>' +
          '<p>When you choose or drop a file, your browser reads it directly into the page\'s memory. All editing, rendering ' +
          'and conversion happens on your device with JavaScript. Files are never uploaded to a server, never stored in a ' +
          'database and never shared with anyone. There is no account system and no server that could hold them.</p>' +
          '<p>Files remain in memory only while the page is open. Closing, reloading or navigating away clears them. Files ' +
          'you download are saved by your browser like any other download, to a location you choose.</p>' +
          '<h3>What is collected</h3>' +
          '<p>Nothing. PDF Toolkit does not use cookies, local storage, analytics, advertising or tracking pixels. The site ' +
          'does not ask for your name, email address or any other personal information.</p>' +
          '<h3>Third-party requests</h3>' +
          '<p>To work, the page loads a small number of files from public content delivery networks when it opens:</p>' +
          '<ul>' +
            '<li><strong>cdnjs (Cloudflare)</strong> delivers the PDF.js, pdf-lib and JSZip libraries, and the PDF.js worker that runs in the background.</li>' +
            '<li><strong>Google Fonts</strong> delivers the Inter typeface used for the page\'s text.</li>' +
          '</ul>' +
          '<p>Like any request for a file on the web, these requests share your IP address and browser user-agent with those ' +
          'providers. They do not include the names, contents or page counts of any files you choose; your files are never ' +
          'part of a network request. If you would prefer to avoid these requests, you can download the libraries and font ' +
          'and host them yourself; the page\'s tools need the libraries to run.</p>' +
          '<h3>Your choices</h3>' +
          '<p>You do not need to create an account or provide any information to use any tool. If you have questions about ' +
          'this policy, use the Contact option in the footer to prepare a message for the person who provided this site.</p>'
      };
    }

    if (type === 'terms') {
      return {
        title: 'Terms of Use',
        html:
          '<p class="modal-meta">Last updated: 24 December 2026</p>' +
          '<p>By using PDF Toolkit, you agree to these terms. If you do not agree, please do not use the site.</p>' +
          '<h3>What you may use it for</h3>' +
          '<p>PDF Toolkit is provided for personal and commercial document work. You may use it to merge, split, compress, ' +
          'rotate and convert files you own or have permission to edit. You are responsible for making sure you have the ' +
          'right to process each document and for respecting any copyright, privacy or confidentiality rules that apply to it.</p>' +
          '<h3>No warranty</h3>' +
          '<p>The tools are provided “as is” and “as available”, without warranties of any kind, express or implied. ' +
          'Conversion and compression can change a document: Compress PDF rasterizes pages, which removes selectable text, ' +
          'links and form fields, and all tools may alter formatting. Always keep a copy of your original and check the ' +
          'result before relying on it.</p>' +
          '<h3>Limitation of liability</h3>' +
          '<p>To the fullest extent allowed by law, the people who provide PDF Toolkit are not liable for any loss, damage ' +
          'or data loss arising from use of the site or from files it produces, whether the claim is based on contract, ' +
          'negligence or anything else.</p>' +
          '<h3>Changes and availability</h3>' +
          '<p>The site may change, be unavailable or be discontinued at any time. These terms may be updated; the date ' +
          'above shows the latest revision. Continued use after a change means you accept the updated terms.</p>' +
          '<h3>Contact</h3>' +
          '<p>Questions about these terms can be sent to the person or team who provided this site, using the Contact ' +
          'option in the footer.</p>'
      };
    }

    return null;
  }

  function openModal(type) {
    var content = buildModal(type);
    if (!content) return;
    if (dom.modal.hidden) lastFocus = document.activeElement;
    dom.modalTitle.textContent = content.title;
    dom.modalBody.innerHTML = content.html;
    dom.modal.hidden = false;
    document.body.style.overflow = 'hidden';
    dom.modalClose.focus();
  }

  function closeModal() {
    if (dom.modal.hidden) return;
    dom.modal.hidden = true;
    dom.modalBody.innerHTML = '';
    document.body.style.overflow = '';
    state.pendingFiles = null;
    var target = lastFocus;
    lastFocus = null;
    if (target && document.contains(target) && typeof target.focus === 'function') target.focus();
  }

  function fallbackCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    area.remove();
    return ok;
  }

  async function copyDiagnostics() {
    var text = diagnosticsText();
    var ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (e) { ok = false; }
    if (!ok) ok = fallbackCopy(text);
    var status = document.getElementById('diagStatus');
    if (status) {
      status.textContent = ok
        ? 'Copied to your clipboard. Paste it into your message.'
        : 'Could not copy automatically. Select the text above and copy it manually.';
    }
  }

  /* =========================================================
     16. Event wiring
     ========================================================= */
  function setNavOpen(open) {
    dom.primaryNav.classList.toggle('open', open);
    dom.navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    dom.navToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }

  function wireDropzone(zone, input, onFiles) {
    zone.addEventListener('click', function (event) {
      if (event.target.closest('button')) return;
      input.click();
    });
    zone.addEventListener('dragenter', function (event) {
      event.preventDefault();
      event.stopPropagation();
      zone.classList.add('is-dragover');
    });
    zone.addEventListener('dragover', function (event) {
      event.preventDefault();
      event.stopPropagation();
      zone.classList.add('is-dragover');
    });
    zone.addEventListener('dragleave', function (event) {
      if (event.relatedTarget && zone.contains(event.relatedTarget)) return;
      zone.classList.remove('is-dragover');
    });
    zone.addEventListener('drop', function (event) {
      event.preventDefault();
      event.stopPropagation();
      zone.classList.remove('is-dragover');
      var files = event.dataTransfer ? Array.prototype.slice.call(event.dataTransfer.files) : [];
      if (files.length) onFiles(files);
    });
  }

  function init() {
    // ----- Homepage upload -----
    wireDropzone(dom.heroDropzone, dom.heroFileInput, handleHeroFiles);
    dom.heroSelectBtn.addEventListener('click', function () { dom.heroFileInput.click(); });
    dom.heroFileInput.addEventListener('change', function () {
      var files = Array.prototype.slice.call(dom.heroFileInput.files || []);
      dom.heroFileInput.value = '';
      if (files.length) handleHeroFiles(files);
    });

    // ----- Tool upload -----
    wireDropzone(dom.toolDropzone, dom.toolFileInput, addFiles);
    dom.toolSelectBtn.addEventListener('click', function () { dom.toolFileInput.click(); });
    dom.toolFileInput.addEventListener('change', function () {
      var files = Array.prototype.slice.call(dom.toolFileInput.files || []);
      dom.toolFileInput.value = '';
      if (files.length) addFiles(files);
    });

    // ----- File list buttons (delegated, because the list is redrawn) -----
    dom.fileList.addEventListener('click', function (event) {
      var btn = event.target.closest('button[data-action]');
      if (!btn || state.busy) return;
      var index = -1;
      for (var i = 0; i < state.files.length; i++) {
        if (state.files[i].id === btn.dataset.id) { index = i; break; }
      }
      if (index < 0) return;
      if (btn.dataset.action === 'remove') removeFile(index);
      else if (btn.dataset.action === 'up') moveFile(index, -1);
      else if (btn.dataset.action === 'down') moveFile(index, 1);
    });

    // ----- Option controls (delegated) -----
    dom.optionsArea.addEventListener('input', function (event) {
      var el = event.target;
      if (el.id === 'pageRange') {
        state.rangeValue = el.value;
        clearResult();
      } else if (el.id === 'qualityRange') {
        state.quality = Number(el.value);
        var output = document.getElementById('qualityValue');
        if (output) output.textContent = state.quality + '%';
        clearResult();
      }
    });

    dom.optionsArea.addEventListener('change', function (event) {
      var el = event.target;
      if (el.id === 'jpgResolution') {
        state.jpgScale = Number(el.value);
        clearResult();
      } else if (el.id === 'rotateSelectAll') {
        selectAllPages(el.checked);
      } else if (el.dataset && el.dataset.pageSelect !== undefined) {
        setPageSelected(Number(el.dataset.pageSelect), el.checked);
      }
    });

    dom.optionsArea.addEventListener('click', function (event) {
      if (state.tool !== 'rotate' || state.busy) return;
      var bulk = event.target.closest('[data-rotate-bulk]');
      if (bulk) { bulkRotate(bulk.dataset.rotateBulk); return; }
      var pageBtn = event.target.closest('[data-page-rotate]');
      if (pageBtn) rotatePage(Number(pageBtn.dataset.index), pageBtn.dataset.pageRotate === 'right' ? 90 : -90);
    });

    // ----- Run / reset / results -----
    dom.toolRunBtn.addEventListener('click', runTool);
    dom.toolResetBtn.addEventListener('click', startOver);

    dom.toolResult.addEventListener('click', function (event) {
      if (!state.result) return;
      var download = event.target.closest('[data-download]');
      if (download && state.result.blob) {
        downloadBlob(state.result.blob, state.result.filename);
        return;
      }
      var jpg = event.target.closest('[data-jpg-index]');
      if (jpg && state.result.pages) {
        var page = state.result.pages[Number(jpg.dataset.jpgIndex)];
        if (page) downloadBlob(page.blob, page.filename);
        return;
      }
      var zip = event.target.closest('[data-zip]');
      if (zip && state.result.zipBlob) downloadBlob(state.result.zipBlob, state.result.zipName);
    });

    // ----- FAQ accordion -----
    Array.prototype.forEach.call(document.querySelectorAll('.faq-toggle'), function (btn) {
      btn.addEventListener('click', function () {
        var item = btn.closest('.faq-item');
        var wasOpen = item.classList.contains('open');
        Array.prototype.forEach.call(document.querySelectorAll('.faq-item.open'), function (other) {
          other.classList.remove('open');
          var otherBtn = other.querySelector('.faq-toggle');
          if (otherBtn) otherBtn.setAttribute('aria-expanded', 'false');
        });
        if (!wasOpen) {
          item.classList.add('open');
          btn.setAttribute('aria-expanded', 'true');
        }
      });
    });

    // ----- Mobile navigation -----
    dom.navToggle.addEventListener('click', function () {
      setNavOpen(!dom.primaryNav.classList.contains('open'));
    });
    dom.primaryNav.addEventListener('click', function (event) {
      if (event.target.closest('a, button')) setNavOpen(false);
    });
    document.addEventListener('click', function (event) {
      if (!dom.primaryNav.classList.contains('open')) return;
      if (!event.target.closest('.site-header')) setNavOpen(false);
    });

    // ----- Any button with data-modal opens a panel -----
    document.addEventListener('click', function (event) {
      var trigger = event.target.closest('[data-modal]');
      if (!trigger) return;
      event.preventDefault();
      setNavOpen(false);
      openModal(trigger.dataset.modal);
    });

    // ----- Modal close, keyboard and focus trapping -----
    dom.modalClose.addEventListener('click', closeModal);
    dom.modal.addEventListener('click', function (event) {
      if (event.target.closest('[data-close-modal]')) closeModal();
    });

    dom.modalBody.addEventListener('click', function (event) {
      var chooserBtn = event.target.closest('[data-chooser-tool]');
      if (chooserBtn) {
        var toolId = chooserBtn.dataset.chooserTool;
        var files = state.pendingFiles ? state.pendingFiles.slice() : [];
        closeModal();
        if (TOOLS[toolId]) openTool(toolId, files.length ? files : null);
        return;
      }
      if (event.target.closest('[data-copy-diagnostics]')) copyDiagnostics();
    });

    document.addEventListener('keydown', function (event) {
      if (!dom.modal.hidden) {
        if (event.key === 'Escape') { closeModal(); return; }
        if (event.key === 'Tab') {
          var focusable = dom.modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
          if (!focusable.length) return;
          var first = focusable[0];
          var last = focusable[focusable.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }
        return;
      }
      if (event.key === 'Escape' && dom.primaryNav.classList.contains('open')) setNavOpen(false);
    });

    // Stop the browser from navigating away when a file is dropped outside a dropzone.
    window.addEventListener('dragover', function (event) { event.preventDefault(); });
    window.addEventListener('drop', function (event) { event.preventDefault(); });

    // ----- Routing -----
    window.addEventListener('hashchange', handleRoute);
    handleRoute();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
