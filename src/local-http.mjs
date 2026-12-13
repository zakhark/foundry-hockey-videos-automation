// Windows can assign low ephemeral ports that HTTP clients refuse to contact.
// Fetch standard, "port blocking", entries in the dynamic range (>= 1024).
const blocked = new Set([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566,
  6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

export async function listenForBrowser(server, port = 0, host = '127.0.0.1') {
  for (let attempt = 0; attempt < 8; attempt++) {
    await new Promise((resolve, reject) => {
      function failed(err) {
        server.off('listening', ready);
        reject(err);
      }
      function ready() {
        server.off('error', failed);
        resolve();
      }
      server.once('error', failed);
      server.once('listening', ready);
      server.listen(port, host);
    });
    const assigned = server.address().port;
    if (port !== 0 || !blocked.has(assigned)) return assigned;
    await new Promise(resolve => server.close(resolve));
  }
  throw new Error('Could not allocate a browser-compatible local port.');
}
