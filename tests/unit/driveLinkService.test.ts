import { describe, expect, it, vi } from 'vitest';
import {
  DriveLinkError,
  fetchPublicDriveFile,
  MAX_DRIVE_FILE_BYTES,
  parseGoogleDriveFileId,
} from '../../server/import/driveLinkService';

const SAMPLE_ID = '1aBcDeFgHiJkLmNoPqRsTuVwXyZ_012345';

describe('parseGoogleDriveFileId', () => {
  it('extracts valid IDs from /file/d/, /open?id=, and /uc?id= URLs', () => {
    expect(
      parseGoogleDriveFileId(`https://drive.google.com/file/d/${SAMPLE_ID}/view?usp=sharing`)
    ).toBe(SAMPLE_ID);
    expect(parseGoogleDriveFileId(`https://drive.google.com/u/0/file/d/${SAMPLE_ID}/edit`)).toBe(
      SAMPLE_ID
    );
    expect(parseGoogleDriveFileId(`https://drive.google.com/open?id=${SAMPLE_ID}`)).toBe(SAMPLE_ID);
    expect(
      parseGoogleDriveFileId(`https://drive.google.com/uc?export=download&id=${SAMPLE_ID}`)
    ).toBe(SAMPLE_ID);
  });

  it('rejects non-Google hosts, invalid protocols, credentials, non-standard ports, and bad IDs', () => {
    expect(parseGoogleDriveFileId(`https://evil.com/file/d/${SAMPLE_ID}/view`)).toBeNull();
    expect(parseGoogleDriveFileId(`http://169.254.169.254/latest/meta-data/`)).toBeNull();
    expect(parseGoogleDriveFileId(`https://drive.google.com.evil.com/open?id=${SAMPLE_ID}`)).toBeNull();
    expect(parseGoogleDriveFileId(`ftp://drive.google.com/open?id=${SAMPLE_ID}`)).toBeNull();
    expect(parseGoogleDriveFileId(`https://user:pass@drive.google.com/open?id=${SAMPLE_ID}`)).toBeNull();
    expect(parseGoogleDriveFileId(`https://drive.google.com:8443/open?id=${SAMPLE_ID}`)).toBeNull();
    expect(parseGoogleDriveFileId('https://drive.google.com/open?id=short')).toBeNull();
    expect(parseGoogleDriveFileId('https://drive.google.com/open?id=bad$chars!12345')).toBeNull();
    expect(parseGoogleDriveFileId('not a url')).toBeNull();
  });
});

describe('fetchPublicDriveFile', () => {
  it('downloads a public file following allow-listed redirects and decodes UTF-8 filename', async () => {
    const payload = '#include <iostream>\nint main() { return 0; }\n';
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: {
            location: `https://drive.usercontent.google.com/download?id=${SAMPLE_ID}&export=download`,
          },
        })
      )
      .mockResolvedValueOnce(
        new Response(payload, {
          status: 200,
          headers: {
            'content-type': 'text/x-c++src; charset=utf-8',
            'content-disposition': "attachment; filename*=UTF-8''lab%20one.cpp",
          },
        })
      );

    const result = await fetchPublicDriveFile(
      `https://drive.google.com/file/d/${SAMPLE_ID}/view`,
      { fetchImpl }
    );

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0]?.[1]?.redirect).toBe('manual');
    expect(result.filename).toBe('lab one.cpp');
    expect(result.mimeType).toBe('text/x-c++src');
    expect(result.sizeBytes).toBe(Buffer.byteLength(payload));
    expect(Buffer.from(result.contentBase64, 'base64').toString('utf8')).toBe(payload);
  });

  it('blocks SSRF redirects to disallowed hosts and non-HTTPS schemes', async () => {
    const evilHostFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://169.254.169.254/latest/meta-data/' },
      })
    );

    await expect(
      fetchPublicDriveFile(`https://drive.google.com/open?id=${SAMPLE_ID}`, {
        fetchImpl: evilHostFetch,
      })
    ).rejects.toMatchObject({
      name: 'DriveLinkError',
      statusCode: 403,
      code: 'DISALLOWED_REDIRECT_HOST',
    });

    const httpRedirectFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: `http://drive.usercontent.google.com/download?id=${SAMPLE_ID}` },
      })
    );

    await expect(
      fetchPublicDriveFile(`https://drive.google.com/open?id=${SAMPLE_ID}`, {
        fetchImpl: httpRedirectFetch,
      })
    ).rejects.toMatchObject({
      name: 'DriveLinkError',
      statusCode: 403,
      code: 'DISALLOWED_REDIRECT_PROTOCOL',
    });
  });

  it('rejects redirect chains exceeding maxRedirects (3)', async () => {
    const loopFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(null, {
        status: 302,
        headers: {
          location: `https://drive.google.com/uc?export=download&id=${SAMPLE_ID}`,
        },
      })
    );

    await expect(
      fetchPublicDriveFile(`https://drive.google.com/open?id=${SAMPLE_ID}`, {
        fetchImpl: loopFetch,
      })
    ).rejects.toMatchObject({
      statusCode: 502,
      code: 'TOO_MANY_REDIRECTS',
    });
    expect(loopFetch).toHaveBeenCalledTimes(4);
  });

  it('rejects HTML sign-in pages with 403 and generic HTML pages with 422', async () => {
    const signInFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('<html><body>Sign in to continue at accounts.google.com</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    );

    await expect(
      fetchPublicDriveFile(`https://drive.google.com/open?id=${SAMPLE_ID}`, {
        fetchImpl: signInFetch,
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      code: 'DRIVE_ACCESS_DENIED',
      message: expect.stringMatching(/Anyone with the link/i),
    });

    const genericHtmlFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('<!DOCTYPE html><html><body>Interstitial page</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    );

    await expect(
      fetchPublicDriveFile(`https://drive.google.com/open?id=${SAMPLE_ID}`, {
        fetchImpl: genericHtmlFetch,
      })
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'DRIVE_HTML_RESPONSE',
      message: expect.stringMatching(/download it locally/i),
    });

    const disguisedHtmlFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('<!DOCTYPE html><html><body>Request access</body></html>', {
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      })
    );

    await expect(
      fetchPublicDriveFile(`https://drive.google.com/open?id=${SAMPLE_ID}`, {
        fetchImpl: disguisedHtmlFetch,
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      code: 'DRIVE_ACCESS_DENIED',
    });
  });

  it('enforces the 10 MB limit via Content-Length and streaming body chunks', async () => {
    const hugeHeaderFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('small', {
        status: 200,
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(MAX_DRIVE_FILE_BYTES + 1),
        },
      })
    );

    await expect(
      fetchPublicDriveFile(`https://drive.google.com/open?id=${SAMPLE_ID}`, {
        fetchImpl: hugeHeaderFetch,
      })
    ).rejects.toMatchObject({
      statusCode: 413,
      code: 'FILE_TOO_LARGE',
    });

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(60));
        controller.enqueue(new Uint8Array(60));
        controller.close();
      },
    });
    const streamLimitFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(stream, {
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      })
    );

    await expect(
      fetchPublicDriveFile(`https://drive.google.com/open?id=${SAMPLE_ID}`, {
        fetchImpl: streamLimitFetch,
        maxBytes: 100,
      })
    ).rejects.toMatchObject({
      statusCode: 413,
      code: 'FILE_TOO_LARGE',
    });
  });

  it('maps aborts/timeouts to 504 DriveLinkError and invalid input URLs to 400', async () => {
    await expect(fetchPublicDriveFile('https://example.com/file.cpp')).rejects.toBeInstanceOf(
      DriveLinkError
    );
    await expect(fetchPublicDriveFile('https://example.com/file.cpp')).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_DRIVE_URL',
    });

    const timeoutFetch = vi.fn<typeof fetch>().mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );

    await expect(
      fetchPublicDriveFile(`https://drive.google.com/open?id=${SAMPLE_ID}`, {
        fetchImpl: timeoutFetch,
        timeoutMs: 25,
      })
    ).rejects.toMatchObject({
      statusCode: 504,
      code: 'DRIVE_TIMEOUT',
    });
  });
});
