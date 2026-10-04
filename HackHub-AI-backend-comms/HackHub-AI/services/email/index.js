const { getEmailProvider, createEmailProvider, isSmtpConfigured } = require("./providerFactory");

module.exports = {
  getEmailProvider,
  createEmailProvider,
  isSmtpConfigured,
};
