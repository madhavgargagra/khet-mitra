import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

export async function waitFor(check, label, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await pause(200);
  }
  throw new Error('Timed out waiting for ' + label, { cause:lastError });
}

export async function openChrome() {
  const temp = tmpdir();
  const profile = await mkdtemp(join(temp, 'khet-qa-'));
  const executable = process.env.CHROME_PATH ||
    (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' :
      process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
  const chrome = spawn(executable, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank'
  ], { stdio:'ignore' });
  let failure;
  chrome.on('error', error => { failure = error; });
  let socket;
  async function close() {
    socket?.close();
    if (chrome.pid && chrome.exitCode === null && chrome.signalCode === null) {
      const exited = new Promise(resolve => chrome.once('exit', resolve));
      chrome.kill();
      await exited;
    }
    if (dirname(profile) === temp) await rm(profile, { recursive:true, force:true, maxRetries:5 });
  }

  try {
    const activePort = join(profile, 'DevToolsActivePort');
    const [port, path] = (await waitFor(() => readFile(activePort, 'utf8'), 'Chrome debugger', 15_000)).trim().split(/\r?\n/);
    socket = new WebSocket('ws://127.0.0.1:' + port + path);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once:true });
      socket.addEventListener('error', reject, { once:true });
    });
    const listeners = new Set();
    const calls = new Map();
    let requestId = 0;
    socket.addEventListener('message', ({ data }) => {
      const reply = JSON.parse(data);
      if (!reply.id) {
        for (const listener of listeners) listener(reply);
        return;
      }
      calls.get(reply.id)?.(reply);
      calls.delete(reply.id);
    });
    const call = (method, params, sessionId) => new Promise((resolve, reject) => {
      const id = ++requestId;
      const timeout = setTimeout(() => {
        calls.delete(id);
        reject(new Error('Chrome debugger timed out for ' + method));
      }, 15_000);
      calls.set(id, reply => {
        clearTimeout(timeout);
        if (reply.error) reject(new Error(reply.error.message));
        else resolve(reply.result);
      });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });

    async function tab() {
      const { browserContextId } = await call('Target.createBrowserContext');
      const { targetId } = await call('Target.createTarget', { url:'about:blank', browserContextId });
      const { sessionId } = await call('Target.attachToTarget', { targetId, flatten:true });
      const send = (method, params) => call(method, params, sessionId);
      const evaluate = async (fn, ...args) => {
        const expression = '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')';
        const { result, exceptionDetails } = await send('Runtime.evaluate', {
          expression, returnByValue:true, awaitPromise:true
        });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
        return result.value;
      };
      await send('Page.enable');
      await send('Network.enable');
      const onEvent = listener => {
        const scoped = event => {
          if (event.sessionId === sessionId) listener(event.method, event.params);
        };
        listeners.add(scoped);
        return () => listeners.delete(scoped);
      };
      return { send, evaluate, onEvent };
    }

    return { tab, close };
  } catch (error) {
    await close();
    throw failure || error;
  }
}
