// Stand-in for the Claude SDK inside the workflow tests: asks the test's own answers instead of the real service.
module.exports = class { constructor(o) { this.messages = { create: (body, options) => globalThis.testClaude(body, options, o) }; } };
