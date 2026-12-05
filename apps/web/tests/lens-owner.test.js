import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, StrictMode, useEffect } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';
import { createLensOwner } from '../src/lens-owner.js';

function fakeSession() {
  let live = 0;
  let tracker = false;
  const session = {
    max: 0,
    live: () => live,
    hasTracker: () => tracker,
    hasCamera: () => live > 0,
    async load() {
      tracker = true;
    },
    async openCamera() {
      live += 1;
      session.max = Math.max(session.max, live);
    },
    releaseCamera() {
      live = 0;
    },
    dispose() {
      session.releaseCamera();
    },
  };
  return session;
}

function withDocument() {
  const win = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  };
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Node = win.Node;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = win.document.createElement('div');
  win.document.body.append(host);
  return {
    host,
    restore() {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
      }
      win.close();
    },
  };
}

test('a start that finishes after close does not leave the camera on', async () => {
  let entered;
  let live = 0;
  const session = {
    hasTracker: () => true,
    hasCamera: () => live > 0,
    async load() {},
    openCamera() {
      return new Promise((resolve) => {
        entered = () => {
          live = 1;
          resolve();
        };
      });
    },
    releaseCamera() {
      live = 0;
    },
    dispose() {
      session.releaseCamera();
    },
  };
  const owner = createLensOwner(session);
  const pending = owner.open();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(typeof entered, 'function');
  owner.dispose();
  entered();
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'stale');
  assert.equal(session.hasCamera(), false);
});

test('overlapping opens keep a single camera', async () => {
  const session = fakeSession();
  const owner = createLensOwner(session);
  const first = owner.open();
  const second = owner.open();
  const results = await Promise.all([first, second]);
  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.equal(session.live(), 1);
  assert.equal(session.max, 1);
  owner.dispose();
  assert.equal(session.live(), 0);
});

test('the camera opens while tracking is still loading', async () => {
  let finish;
  let live = 0;
  const session = {
    hasTracker: () => false,
    hasCamera: () => live > 0,
    load() {
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
    async openCamera() {
      live = 1;
    },
    releaseCamera() {
      live = 0;
    },
    dispose() {
      session.releaseCamera();
    },
  };
  const owner = createLensOwner(session);
  const result = await owner.open();
  assert.equal(result.ok, true);
  assert.equal(live, 1);
  assert.equal(session.hasTracker(), false);
  finish();
  const ready = await result.tracker;
  assert.equal(ready.ok, true);
  owner.dispose();
  assert.equal(live, 0);
});

test('a tracker failure after the camera opens leaves the camera until close', async () => {
  let live = 0;
  const session = {
    hasTracker: () => false,
    hasCamera: () => live > 0,
    load() {
      return Promise.reject(new Error('Body tracking did not load. Refresh the page.'));
    },
    async openCamera() {
      live = 1;
    },
    releaseCamera() {
      live = 0;
    },
  };
  const owner = createLensOwner(session);
  const result = await owner.open();
  assert.equal(result.ok, true);
  assert.equal(live, 1);
  await assert.rejects(result.tracker, /did not load/);
  owner.close();
  assert.equal(live, 0);
});

test('a tracker failure after close stays with that open', async () => {
  let rejectLoad;
  let live = 0;
  const session = {
    hasTracker: () => false,
    hasCamera: () => live > 0,
    load() {
      return new Promise((resolve, reject) => {
        rejectLoad = reject;
      });
    },
    async openCamera() {
      live = 1;
    },
    releaseCamera() {
      live = 0;
    },
  };
  const owner = createLensOwner(session);
  const result = await owner.open();
  owner.close();
  rejectLoad(new Error('Body tracking did not load. Refresh the page.'));
  const ready = await result.tracker;
  assert.equal(ready.ok, false);
  assert.equal(ready.reason, 'stale');
  assert.equal(live, 0);
});

test('strict mode remount and unmount leave no extra camera', async () => {
  const page = withDocument();
  const sessions = [];
  function Probe() {
    useEffect(() => {
      const session = fakeSession();
      sessions.push(session);
      const owner = createLensOwner(session);
      owner.open();
      return () => owner.dispose();
    }, []);
    return null;
  }
  const root = createRoot(page.host);
  try {
    await act(async () => {
      root.render(createElement(StrictMode, null, createElement(Probe)));
    });
    await act(async () => {
      await Promise.all(sessions.map((session) => session));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const live = sessions.filter((session) => session.hasCamera());
    assert.equal(live.length, 1);
    assert.equal(Math.max(...sessions.map((session) => session.max)), 1);
    await act(async () => {
      root.unmount();
    });
    assert.equal(sessions.filter((session) => session.hasCamera()).length, 0);
  } finally {
    page.restore();
  }
});
