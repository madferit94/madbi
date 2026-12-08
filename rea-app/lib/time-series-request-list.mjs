export async function readRequestRows(url, fetcher = fetch, signal) {
  const response = await fetcher(url, { method: 'GET', cache: 'no-store', signal });
  if (!response.ok) throw new Error('Request list unavailable');
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('Invalid request list');
  return rows;
}

export async function saveRequest(url, requestId, fetcher = fetch) {
  requestId.current ??= crypto.randomUUID();
  try {
    const response = await fetcher(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: requestId.current }),
    });
    if (response.status === 400 || response.status === 409) {
      const error = await response.json();
      if ((response.status === 400 && error?.code === 'invalid_request_id') ||
          (response.status === 409 && error?.code === 'request_row_unmatched')) {
        requestId.current = null;
        return { status: 'rejected', code: error.code };
      }
    }
    if (!response.ok) return { status: 'unconfirmed' };
  } catch {
    return { status: 'unconfirmed' };
  }

  requestId.current = null;
  try {
    return { status: 'saved', rows: await readRequestRows(url, fetcher) };
  } catch {
    return { status: 'saved_list_unavailable' };
  }
}
