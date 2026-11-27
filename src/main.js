import '@fontsource-variable/manrope';
import '@fontsource/ibm-plex-mono/500.css';
import './style.css';
import { makeDemo } from './demo.js';
import { splitModel } from './geometry.js';
import { MAX_3MF_MIB, MAX_3MF_TRIANGLES, check3mfSize, cleanName, makeStl, partFilename, read3mf } from './three-mf.js';
import { createViewer } from './viewer.js';
import { icon, arrowDown, arrowDownToLine, arrowRight, box, check, circleAlert, circleHelp, cursor, file, focus, layers, shield, upload, x } from './icons.js';

const app = document.querySelector('#app');
app.innerHTML = `
  <header class="site-header" id="top">
    <div class="shell header-inner">
      <a class="wordmark" href="#top"><span class="brand-icon">${icon(layers)}</span> Paint<span class="wordmark-light">to</span>Parts</a>
      <nav aria-label="Main navigation">
        <a class="help-link" href="#how-it-works">${icon(circleHelp)} How it works</a>
        <span class="beta-label"><i></i> BETA TESTING</span>
      </nav>
    </div>
  </header>
  <main class="shell">
    <section class="hero" aria-labelledby="headline">
      <div class="hero-content">
        <div class="eyebrow"><span class="section-tick"></span> FROM PAINT TO PARTS</div>
        <h1 id="headline">Give every color<br class="wide-break"> a shape of<br class="wide-break"> <em>its own.</em></h1>
        <p>Turn painted 3MF models into separate,<br class="desktop-only"> closed parts that fit back together.</p>
        <div class="hero-actions">
          <a class="button button-primary" href="#workbench">${icon(upload)} Upload a 3MF ${icon(arrowDown)}</a>
          <button class="button button-ghost" type="button" data-sample>Try a sample ${icon(arrowRight)}</button>
        </div>
      </div>
      <figure class="hero-preview">
        <div class="stage hero-stage">
          <div class="stage-top"><span class="stage-label"><i></i> DEMO MODEL</span>
            <div class="switch" aria-label="Demo model view">
              <button type="button" data-hero-view="true" aria-pressed="true">${icon(layers)} Exploded</button>
              <button type="button" data-hero-view="false" aria-pressed="false">${icon(box)} Assembled</button>
            </div>
          </div>
          <div class="canvas-mount" id="hero-canvas"></div>
          <span class="stage-bottom">${icon(cursor)} Drag to rotate</span>
        </div>
        <figcaption><span><strong>COLOR STUDY</strong><span class="caption-divider"></span> 3 closed parts</span><span class="swatches" aria-label="Jade, terracotta and honey"><i></i><i></i><i></i></span></figcaption>
      </figure>
    </section>
    <section class="workbench" id="workbench" aria-labelledby="bench-title">
      <div class="bench-heading">
        <div><div class="eyebrow"><span class="section-tick"></span> THE WORKBENCH</div><h2 id="bench-title">Split a model</h2></div>
        <span class="privacy">${icon(shield)} Files stay on your device</span>
      </div>
      <div id="work-area">
        <div class="dropzone" id="dropzone">
          <span class="drop-icon">${icon(file)}</span>
          <strong>Drop a painted 3MF here</strong>
          <span class="drop-note">Up to ${MAX_3MF_MIB} MiB and ${MAX_3MF_TRIANGLES.toLocaleString('en-US')} triangles</span>
          <button class="button browse-button" id="browse" type="button">Browse files ${icon(arrowRight)}</button>
        </div>
        <div id="activity" class="activity" hidden role="status"><span class="spinner"></span><span id="activity-text"></span></div>
        <div id="error" class="notice error" hidden role="alert">${icon(circleAlert)}<span id="error-text"></span><button class="icon-button" id="dismiss-error" type="button" aria-label="Dismiss message">${icon(x)}</button></div>
        <div id="results" class="results" hidden>
          <div class="results-header"><div class="result-file"><span class="drop-icon">${icon(file)}</span><div><h3 id="result-name"></h3><p id="result-detail"></p></div></div><button class="button browse-button" id="replace" type="button">Open another file</button></div>
          <div class="result-layout">
            <div class="stage result-stage">
              <div class="stage-top"><div class="switch" aria-label="Parts view">
                <button type="button" data-result-view="true" aria-pressed="true">${icon(layers)} Exploded</button>
                <button type="button" data-result-view="false" aria-pressed="false">${icon(box)} Assembled</button>
              </div><button type="button" class="icon-button reset-view" id="reset-view" aria-label="Reset 3D view">${icon(focus)}</button></div>
              <div class="canvas-mount" id="result-canvas"></div>
              <span class="stage-bottom">${icon(cursor)} Drag to rotate</span>
            </div>
            <div class="result-panel">
              <div class="result-panel-heading"><h4>Separated parts</h4><span id="part-count"></span></div>
              <div class="part-list" id="part-list"></div>
              <button class="button button-primary download-all" id="download-all" type="button">${icon(arrowDownToLine)} Download all parts</button>
              <p class="export-caption">ZIP with an assembled 3MF and individual STL files</p>
            </div>
          </div>
        </div>
        <input hidden type="file" id="file-input" accept=".3mf,model/3mf,application/vnd.ms-package.3dmanufacturing-3dmodel+xml">
      </div>
      <p class="beta-notice">${icon(circleAlert)} <span><strong>Free during beta testing.</strong> Some models may not split successfully. Check your parts before printing.</span></p>
    </section>
    <section id="how-it-works" class="guide" aria-labelledby="guide-title">
      <h2 id="guide-title">How it works</h2>
      <details><summary>Which 3MF files can I use?</summary><p>Upload a solid mesh painted in Bambu Studio, OrcaSlicer or PrusaSlicer, or a 3MF with solid per-face colors or materials. Save the project as a 3MF with at least two colors. Meshes with open edges, internal holes or deep recesses may fail. Gradients and textures are unsupported.</p></details>
      <details><summary>How do I reassemble my parts?</summary><p>Import the assembled 3MF from the ZIP to keep the original placements and colors. The individual STL files are in millimeters and share the same origin. In your slicer, load them together as parts of one object to retain alignment.</p></details>
      <details><summary>What should I check before printing?</summary><p>Preview each piece in your slicer and confirm the seams, wall thickness and fit. Two color regions with a single flat boundary can form a flat joint. Matching surfaces use the same coordinates. Add clearance for your printer if you plan to assemble parts after printing.</p></details>
    </section>
  </main>
  <footer class="site-footer"><div class="shell footer-inner"><a class="wordmark" href="#top"><span class="brand-icon">${icon(layers)}</span> Paint<span class="wordmark-light">to</span>Parts</a><span>Beta testing · Free during beta testing</span></div></footer>`;

const $ = (selector) => app.querySelector(selector);
const demo = makeDemo();
const heroViewer = createViewer($('#hero-canvas'));
heroViewer.display(splitModel(demo), true);

function attachViewSwitch(attribute, callback) {
  const controls = [...app.querySelectorAll(`[${attribute}]`)];
  const select = (exploded) => {
    for (const button of controls) button.setAttribute('aria-pressed', String((button.getAttribute(attribute) === 'true') === exploded));
    callback(exploded);
  };
  for (const button of controls) button.addEventListener('click', () => select(button.getAttribute(attribute) === 'true'));
  return select;
}

attachViewSwitch('data-hero-view', (exploded) => heroViewer.explode(exploded));
const selectView = attachViewSwitch('data-result-view', (exploded) => resultViewer?.explode(exploded));
const fileInput = $('#file-input');
const dropzone = $('#dropzone');
const activity = $('#activity');
const error = $('#error');
const results = $('#results');
const downloadButton = $('#download-all');
const scrollToBench = () => $('#workbench').scrollIntoView({ block: 'start' });
let resultViewer;
let worker;
let modelName;
let activeSelection;

function setNotice(message) {
  $('#error-text').textContent = message ?? '';
  error.hidden = !message;
}

function setActivity(message) {
  $('#activity-text').textContent = message ?? '';
  activity.hidden = !message;
}

function loadModel(model) {
  modelName = model.name;
  setActivity('Separating colors and checking closed parts…');
  worker.postMessage({ action: 'import', data: model });
}

function resetJob() {
  worker?.terminate();
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.action === 'split') {
      setActivity(null);
      showParts(data.parts);
    } else if (data.action === 'export') {
      downloadButton.disabled = false;
      download(data.archive, data.filename, 'application/zip');
    } else {
      downloadButton.disabled = false;
      setActivity(null);
      setNotice(data.message);
      if (data.operation === 'import') dropzone.hidden = false;
    }
  };
  worker.onerror = () => {
    setActivity(null);
    setNotice('The geometry engine stopped unexpectedly. Try the file again or use a smaller model.');
    dropzone.hidden = false;
    downloadButton.disabled = false;
  };
  setNotice(null);
  dropzone.hidden = true;
  results.hidden = true;
  downloadButton.disabled = false;
  return worker;
}

async function loadFile(file) {
  if (!file) return;
  const job = resetJob();
  setActivity('Reading your 3MF…');
  try {
    if (!/\.3mf$/i.test(file.name)) throw new Error('Choose a file with the .3mf extension.');
    check3mfSize(file.size);
    const bytes = await file.arrayBuffer();
    if (worker !== job) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (worker === job) loadModel(read3mf(new Uint8Array(bytes), file.name));
  } catch (failure) {
    if (worker !== job) return;
    setActivity(null);
    setNotice(failure.message);
    dropzone.hidden = false;
  }
}

function download(data, filename, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

function showParts(parts) {
  results.hidden = false;
  activeSelection = null;
  $('#result-name').textContent = modelName;
  const count = `${parts.length} closed parts`;
  $('#result-detail').innerHTML = `${icon(check)} <span>${count} ready to inspect</span>`;
  $('#part-count').textContent = String(parts.length);
  const list = $('#part-list');
  list.replaceChildren();
  for (const part of parts) {
    const row = document.createElement('div');
    row.className = 'part-row';
    row.innerHTML = `<button class="part-select" type="button" aria-pressed="false"><span class="part-chip"></span><span class="part-name"></span></button><button class="icon-button download-part" type="button">${icon(arrowDownToLine)}</button>`;
    row.querySelector('.part-chip').style.backgroundColor = part.color;
    row.querySelector('.part-name').textContent = part.name;
    const selection = row.querySelector('.part-select');
    selection.addEventListener('click', () => {
      activeSelection = activeSelection === part.number ? null : part.number;
      list.querySelectorAll('.part-select').forEach((button) => button.setAttribute('aria-pressed', String(button === selection && activeSelection !== null)));
      resultViewer.select(activeSelection);
    });
    const downloadPart = row.querySelector('.download-part');
    downloadPart.setAttribute('aria-label', `Download part ${part.number}, ${part.name}, as STL`);
    downloadPart.addEventListener('click', () => download(makeStl(part), partFilename(part), 'model/stl'));
    list.append(row);
  }
  resultViewer ??= createViewer($('#result-canvas'));
  resultViewer.display(parts);
  selectView(true);
}

$('#browse').addEventListener('click', () => fileInput.click());
$('#replace').addEventListener('click', () => fileInput.click());
$('#dismiss-error').addEventListener('click', () => setNotice(null));
$('#reset-view').addEventListener('click', () => resultViewer?.reset());
fileInput.addEventListener('change', () => {
  const [file] = fileInput.files;
  fileInput.value = '';
  loadFile(file);
});
$('#work-area').addEventListener('dragover', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  dropzone.classList.add('dropping');
});
$('#work-area').addEventListener('dragleave', (event) => {
  if (!$('#work-area').contains(event.relatedTarget)) dropzone.classList.remove('dropping');
});
$('#work-area').addEventListener('drop', (event) => {
  event.preventDefault();
  dropzone.classList.remove('dropping');
  loadFile(event.dataTransfer.files[0]);
});
$('[data-sample]').addEventListener('click', () => {
  resetJob();
  loadModel(demo);
  scrollToBench();
});
downloadButton.addEventListener('click', () => {
  setNotice(null);
  downloadButton.disabled = true;
  worker.postMessage({ action: 'export', filename: `${cleanName(modelName)}-parts.zip` });
});
