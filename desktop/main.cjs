const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, Menu, net, protocol, session } = require('electron');

const scheme = 'paint-to-parts';
const origin = `${scheme}://local`;
const webRoot = path.join(__dirname, '..', 'dist');
const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

protocol.registerSchemesAsPrivileged([{
  scheme,
  privileges: { standard: true, secure: true, supportFetchAPI: true },
}]);

async function serveApp(request) {
  try {
    const url = new URL(request.url);
    if (url.hostname !== 'local' || url.port || request.method !== 'GET') {
      return new Response(null, { status: 404 });
    }
    const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const filename = path.resolve(webRoot, `.${pathname}`);
    const relative = path.relative(webRoot, filename);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      return new Response(null, { status: 404 });
    }
    const file = await net.fetch(pathToFileURL(filename).href);
    if (!file.ok) return new Response(null, { status: 404 });

    const headers = new Headers(file.headers);
    headers.set('Content-Security-Policy', policy);
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(file.body, { headers });
  } catch {
    return new Response(null, { status: 404 });
  }
}

function openWindow() {
  const window = new BrowserWindow({
    width: 1360,
    height: 960,
    minWidth: 420,
    minHeight: 560,
    backgroundColor: '#f8f7f2',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.loadURL(`${origin}/`);
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  protocol.handle(scheme, serveApp);
  openWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
