// =============================================
//   HackHub AI Execution Worker — Adapters Registry
// =============================================
const NodeJsViteAdapter = require("./NodeJsViteAdapter");
const NodeJsExpressAdapter = require("./NodeJsExpressAdapter");
const NextJsAdapter = require("./NextJsAdapter");
const PythonAdapter = require("./PythonAdapter");
const StaticHtmlAdapter = require("./StaticHtmlAdapter");

const registeredAdapters = [
  new NextJsAdapter(),
  new NodeJsViteAdapter(),
  new NodeJsExpressAdapter(),
  new PythonAdapter(),
  new StaticHtmlAdapter(),
];

/**
 * Detects the runtime adapter for a given project directory.
 * @param {string} projectDir
 * @returns {Promise<BaseAdapter|null>}
 */
async function detectAdapter(projectDir) {
  for (const adapter of registeredAdapters) {
    try {
      const match = await adapter.detect(projectDir);
      if (match) {
        return adapter;
      }
    } catch (err) {
      // Continue checking next adapter
    }
  }
  return null;
}

module.exports = {
  registeredAdapters,
  detectAdapter,
};
