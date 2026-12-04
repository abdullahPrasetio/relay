// Title + one-line hint for a failed send, keyed by the engine's error code
// (Node OS codes, plus ABORT_ERR/ETIMEDOUT tagged by request-engine).
const CERT = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/i;

export function describeRequestError(response) {
  const code = String(response?.code || '');
  const message = String(response?.error || 'Request failed');
  if (code === 'ABORT_ERR') return { title: 'Request cancelled', hint: '' };
  if (code === 'ETIMEDOUT' || /timed out/i.test(message)) {
    return { title: 'Request timed out', hint: 'The server did not answer in time. Raise the timeout in request settings or check the server.' };
  }
  if (/^Pre-request script error/.test(message)) {
    return { title: 'Could not send request', hint: 'Fix the pre-request script; the request was not sent.' };
  }
  let hint = '';
  if (code === 'ECONNREFUSED') hint = 'Nothing is listening at this address. Check that the server is running and the port is right.';
  else if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') hint = 'The host name could not be resolved. Check the URL and your network or VPN.';
  else if (code === 'ECONNRESET' || code === 'EPIPE') hint = 'The server closed the connection. Check the server logs or proxy settings.';
  else if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') hint = 'The host is unreachable from this network. Check your connection, VPN, or proxy.';
  else if (CERT.test(code) || CERT.test(message)) hint = 'The TLS certificate was rejected. Add the CA in settings or turn off SSL verification for this request.';
  return { title: 'Could not send request', hint };
}
