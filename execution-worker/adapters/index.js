// =============================================
//   HackHub AI Execution Worker — Adapters Registry
// =============================================
const BaseAdapter = require("./BaseAdapter");
const NodeAdapter = require("./NodeAdapter");
const FrontendAdapter = require("./FrontendAdapter");
const NodeJsViteAdapter = require("./NodeJsViteAdapter");
const NodeJsExpressAdapter = require("./NodeJsExpressAdapter");
const NextJsAdapter = require("./NextJsAdapter");
const FrontendSpaAdapter = require("./FrontendSpaAdapter");
const PythonAdapter = require("./PythonAdapter");
const JavaAdapter = require("./JavaAdapter");
const GoAdapter = require("./GoAdapter");
const RustAdapter = require("./RustAdapter");
const RubyAdapter = require("./RubyAdapter");
const PhpAdapter = require("./PhpAdapter");
const DockerAdapter = require("./DockerAdapter");
const MultiServiceAdapter = require("./MultiServiceAdapter");
const StaticHtmlAdapter = require("./StaticHtmlAdapter");

const singleAdapters = [
  new NextJsAdapter(),
  new NodeJsViteAdapter(),
  new FrontendSpaAdapter(),
  new NodeJsExpressAdapter(),
  new PythonAdapter(),
  new JavaAdapter(),
  new GoAdapter(),
  new RustAdapter(),
  new RubyAdapter(),
  new PhpAdapter(),
  new StaticHtmlAdapter(),
];

async function detectSingleAdapter(projectDir) {
  for (const adapter of singleAdapters) {
    try {
      const match = await adapter.detect(projectDir);
      if (match) {
        return new adapter.constructor();
      }
    } catch (_) {}
  }
  return null;
}

const registeredAdapters = [
  new MultiServiceAdapter(singleAdapters),
  new DockerAdapter(detectSingleAdapter),
  ...singleAdapters,
];

/**
 * Detects the runtime adapter for a given project directory.
 * Always returns a fresh adapter instance so concurrent jobs never collide.
 * @param {string} projectDir
 * @returns {Promise<BaseAdapter|null>}
 */
async function detectAdapter(projectDir) {
  for (const adapter of registeredAdapters) {
    try {
      const instance =
        adapter instanceof MultiServiceAdapter
          ? new MultiServiceAdapter(singleAdapters)
          : adapter instanceof DockerAdapter
          ? new DockerAdapter(detectSingleAdapter)
          : new adapter.constructor();
      const match = await instance.detect(projectDir);
      if (match) {
        return instance;
      }
    } catch (err) {
      // Continue checking next adapter
    }
  }
  return null;
}

module.exports = {
  registeredAdapters,
  singleAdapters,
  detectAdapter,
  BaseAdapter,
  JavaAdapter,
  NodeAdapter,
  FrontendAdapter,
  PythonAdapter,
  StaticHtmlAdapter,
  MultiServiceAdapter,
  NodeJsExpressAdapter,
  NodeJsViteAdapter,
  NextJsAdapter,
  FrontendSpaAdapter,
  DockerAdapter,
  GoAdapter,
  RustAdapter,
  RubyAdapter,
  PhpAdapter,
};
