// =============================================
//   HackHub AI Execution Worker — Port Manager
// =============================================
const net = require("net");

const RESERVED_PORTS = new Map(); // port -> expiresAtMs
const RESERVATION_TTL_MS = 15000;

function pruneExpired() {
  const now = Date.now();
  for (const [p, exp] of RESERVED_PORTS.entries()) {
    if (exp <= now) RESERVED_PORTS.delete(p);
  }
}

function releasePort(port) {
  RESERVED_PORTS.delete(Number(port));
}

function probePort(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();

    server.on("error", (err) => {
      if (err.code === "EADDRINUSE") {
        resolve(null);
      } else {
        reject(err);
      }
    });

    server.listen(port, "127.0.0.1", () => {
      const boundPort = server.address().port;
      server.close(() => {
        resolve(boundPort);
      });
    });
  });
}

/**
 * Finds an available TCP port on 127.0.0.1 with synchronous pre-reservation
 * to eliminate concurrent job allocation races before bind().
 * @param {number} startingPort
 * @returns {Promise<number>}
 */
async function getAvailablePort(startingPort = 4100) {
  pruneExpired();
  let candidate = Number(startingPort) || 4100;
  for (let attempt = 0; attempt < 200; attempt++) {
    if (RESERVED_PORTS.has(candidate)) {
      candidate++;
      continue;
    }
    RESERVED_PORTS.set(candidate, Date.now() + RESERVATION_TTL_MS);
    try {
      const bound = await probePort(candidate);
      if (bound !== null) {
        RESERVED_PORTS.set(bound, Date.now() + RESERVATION_TTL_MS);
        return bound;
      }
      RESERVED_PORTS.delete(candidate);
      candidate++;
    } catch (err) {
      RESERVED_PORTS.delete(candidate);
      throw err;
    }
  }
  throw new Error(`No available TCP port found starting at ${startingPort}`);
}

module.exports = {
  getAvailablePort,
  releasePort,
};
