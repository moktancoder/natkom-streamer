// Encrypts the given fields (for example the password) in the browser with the server's one-time key.
// Returns {enc:'...'} to send instead of the fields. If the browser cannot (plain HTTP on another PC), the fields are returned unchanged.
async function NSeal(fields) {
  if (!(window.crypto && crypto.subtle)) return fields;
  try {
    const k = await (await fetch('/api/key', { cache: 'no-store' })).json();
    const der = Uint8Array.from(atob(k.key), c => c.charCodeAt(0));
    const pub = await crypto.subtle.importKey('spki', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
    const ct = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pub, new TextEncoder().encode(JSON.stringify({ ...fields, n: k.nonce })));
    let s = ''; new Uint8Array(ct).forEach(b => s += String.fromCharCode(b));
    return { enc: btoa(s) };
  } catch (e) { throw new Error('Could not encrypt the password (is it very long?)'); }
}
