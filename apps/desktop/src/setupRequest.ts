// A transport or server failure cannot tell us whether a pairing write committed.
// Keep it distinct from a definitive rejection from the setup API.
export class SetupRequestError extends Error {
  constructor(readonly reason: 'network' | 'server') {
    super(reason === 'network'
      ? 'Couldn’t reach Lucidity. Check your network and try again.'
      : 'The Lucidity server couldn’t confirm setup. Try again in a moment.');
  }
}

export async function setupRequest(request: typeof fetch, url: URL, init: RequestInit) {
  let response: Response;
  try { response = await request(url, init); }
  catch { throw new SetupRequestError('network'); }
  if (response.status >= 500) throw new SetupRequestError('server');
  return response;
}

export async function setupResponse(response: Response) {
  try { return await response.json(); }
  catch (error) { throw new SetupRequestError(error instanceof SyntaxError ? 'server' : 'network'); }
}
