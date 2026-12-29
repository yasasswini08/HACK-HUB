// =============================================
//   HackHub AI Execution Worker — Node Adapter
// =============================================
// Unified backend Node.js adapter facade supporting Express, NestJS,
// Fastify, Koa, Hapi, Restify, and standalone Node.js servers.

const NodeJsExpressAdapter = require("./NodeJsExpressAdapter");

class NodeAdapter extends NodeJsExpressAdapter {
  constructor() {
    super();
    this.name = "NodeAdapter";
  }
}

module.exports = NodeAdapter;
