// =============================================
//   HackHub AI Execution Worker — Port Manager
// =============================================
const net = require("net");

/**
 * Finds an available TCP port on 127.0.0.1.
 * @param {number} startingPort
 * @returns {Promise<number>}
 */
function getAvailablePort(startingPort = 4100) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();

    server.on("error", (err) => {
      if (err.code === "EADDRINUSE") {
        resolve(getAvailablePort(startingPort + 1));
      } else {
        reject(err);
      }
    });

    server.listen(startingPort, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

module.exports = {
  getAvailablePort,
};
