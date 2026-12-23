// Deterministic tests for the production audio Range probe: valid 206
// partial delivery, bounded cancellation/abort of unexpected responses and
// representative header/body contract failures against a local HTTP server.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

import { probeAudioRange } from '../../tools/smoke-production.mjs';

async function startServer(handler) {
  const server = createServer(handler);
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/albums/test-album/audio/01.m4a`,
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolveClose) => server.close(resolveClose));
    },
  };
}

async function expectClosed(promise, label) {
  const closed = await Promise.race([
    promise,
    new Promise((resolveTimeout) => setTimeout(() => resolveTimeout(false), 2000)),
  ]);
  assert.equal(closed, true, label);
}

async function expectProbeFailure(url, pattern, options = {}) {
  await assert.rejects(
    probeAudioRange(url, { albumId: 'test-album', track: 'audio/01.m4a', ...options }),
    (error) => {
      assert.match(error.message, /album test-album/);
      assert.match(error.message, /audio\/01\.m4a/);
      assert.match(error.message, new RegExp(url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.match(error.message, pattern);
      return true;
    },
  );
}

test('probeAudioRange accepts a bounded GET 206 response with a valid Content-Range and audio/mp4 body', async () => {
  const requests = [];
  const server = await startServer((req, res) => {
    requests.push({ method: req.method, range: req.headers.range });
    res.writeHead(206, {
      'Content-Type': 'audio/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Range': 'bytes 0-99/3706642',
      'Content-Length': '100',
    });
    res.end(Buffer.alloc(100, 7));
  });
  try {
    const result = await probeAudioRange(server.url, {
      albumId: 'test-album',
      track: 'audio/01.m4a',
    });
    assert.deepEqual(requests, [{ method: 'GET', range: 'bytes=0-99' }]);
    assert.equal(result.totalBytes, 3706642);
    assert.equal(result.bytes, 100);
    assert.equal(result.contentRange, 'bytes 0-99/3706642');
    assert.equal(result.contentType, 'audio/mp4');
  } finally {
    await server.close();
  }
});

test('probeAudioRange rejects an unexpected HTTP 200 full response before consuming its body and aborts the connection', async () => {
  let written = 0;
  let resolveClosed;
  const closed = new Promise((resolvePromise) => {
    resolveClosed = resolvePromise;
  });
  const server = await startServer((req, res) => {
    res.writeHead(200, {
      'Content-Type': 'audio/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(10 * 1024 * 1024),
    });
    res.flushHeaders();
    const chunk = Buffer.alloc(1024, 1);
    res.write(chunk);
    written += chunk.length;
    res.on('close', () => resolveClosed(true));
  });
  try {
    await expectProbeFailure(server.url, /expected HTTP 206 Partial Content.*got HTTP 200/);
    await expectClosed(closed, 'unexpected full response socket was cancelled/aborted');
    assert.equal(written, 1024, 'probe did not read the complete audio asset');
  } finally {
    await server.close();
  }
});

test('probeAudioRange rejects incorrect MIME type, missing Accept-Ranges and missing/invalid Content-Range headers before reading the body', async () => {
  const cases = [
    {
      label: 'wrong MIME',
      headers: {
        'Content-Type': 'audio/mpeg',
        'Accept-Ranges': 'bytes',
        'Content-Range': 'bytes 0-99/500',
      },
      pattern: /expected Content-Type audio\/mp4, got "audio\/mpeg"/,
    },
    {
      label: 'missing Accept-Ranges',
      headers: {
        'Content-Type': 'audio/mp4',
        'Content-Range': 'bytes 0-99/500',
      },
      pattern: /expected Accept-Ranges: bytes, got null/,
    },
    {
      label: 'missing Content-Range',
      headers: {
        'Content-Type': 'audio/mp4',
        'Accept-Ranges': 'bytes',
      },
      pattern: /expected valid Content-Range bytes 0-99\/<total>, got null/,
    },
    {
      label: 'wildcard Content-Range',
      headers: {
        'Content-Type': 'audio/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Range': 'bytes 0-99/*',
      },
      pattern: /expected valid Content-Range/,
    },
    {
      label: 'wrong interval',
      headers: {
        'Content-Type': 'audio/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Range': 'bytes 0-98/500',
      },
      pattern: /expected Content-Range bytes 0-99\/<total>/,
    },
    {
      label: 'impossible total',
      headers: {
        'Content-Type': 'audio/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Range': 'bytes 0-99/99',
      },
      pattern: /with total > 99/,
    },
  ];
  for (const entry of cases) {
    let resolveClosed;
    const closed = new Promise((resolvePromise) => {
      resolveClosed = resolvePromise;
    });
    const server = await startServer((req, res) => {
      res.writeHead(206, entry.headers);
      res.flushHeaders();
      res.write(Buffer.alloc(10));
      res.on('close', () => resolveClosed(true));
    });
    try {
      await expectProbeFailure(server.url, entry.pattern);
      await expectClosed(closed, `${entry.label}: response body cancelled/aborted`);
    } finally {
      await server.close();
    }
  }
});

test('probeAudioRange rejects truncated and oversized response bodies', async () => {
  {
    const server = await startServer((req, res) => {
      res.writeHead(206, {
        'Content-Type': 'audio/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Range': 'bytes 0-99/500',
      });
      res.write(Buffer.alloc(60, 3));
      res.end();
    });
    try {
      await expectProbeFailure(server.url, /truncated range response body: expected 100 bytes, got 60/);
    } finally {
      await server.close();
    }
  }
  {
    let resolveClosed;
    const closed = new Promise((resolvePromise) => {
      resolveClosed = resolvePromise;
    });
    const server = await startServer((req, res) => {
      res.writeHead(206, {
        'Content-Type': 'audio/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Range': 'bytes 0-99/500',
      });
      res.write(Buffer.alloc(150, 4));
      res.on('close', () => resolveClosed(true));
    });
    try {
      await expectProbeFailure(server.url, /range response body exceeded 100 bytes/);
      await expectClosed(closed, 'oversized response body was cancelled');
    } finally {
      await server.close();
    }
  }
  {
    const server = await startServer((req, res) => {
      res.writeHead(206, {
        'Content-Type': 'audio/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Range': 'bytes 0-99/500',
        'Content-Length': '101',
      });
      res.end(Buffer.alloc(101, 5));
    });
    try {
      await expectProbeFailure(server.url, /expected Content-Length 100, got "101"/);
    } finally {
      await server.close();
    }
  }
});

test('probeAudioRange applies an explicit timeout to hanging headers and hanging response bodies', async () => {
  {
    let resolveClosed;
    const closed = new Promise((resolvePromise) => {
      resolveClosed = resolvePromise;
    });
    const server = await startServer((req, res) => {
      res.on('close', () => resolveClosed(true));
    });
    try {
      await expectProbeFailure(server.url, /timed out after 500ms/, { timeoutMs: 500 });
      await expectClosed(closed, 'timed-out request aborted');
    } finally {
      await server.close();
    }
  }
  {
    let resolveClosed;
    const closed = new Promise((resolvePromise) => {
      resolveClosed = resolvePromise;
    });
    const server = await startServer((req, res) => {
      res.writeHead(206, {
        'Content-Type': 'audio/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Range': 'bytes 0-99/500',
      });
      res.write(Buffer.alloc(40));
      res.on('close', () => resolveClosed(true));
    });
    try {
      await expectProbeFailure(server.url, /body timed out after 500ms/, { timeoutMs: 500 });
      await expectClosed(closed, 'timed-out body aborted');
    } finally {
      await server.close();
    }
  }
});
