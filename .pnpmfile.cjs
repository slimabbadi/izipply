// typescript-eslint and dependency-cruiser need the JavaScript compiler API, which TypeScript 7
// (native) does not ship. Resolve their `typescript` dependency/peer to a 6.0 compiler for those
// packages only; tsc and the rest of the repo stay on TypeScript 7. Drop this once they support
// TypeScript 7.1+ (https://github.com/typescript-eslint/typescript-eslint/issues/10940).
const linterPackages = /^(typescript-eslint|@typescript-eslint\/.+)$/;
const compilerApiPackages = /^dependency-cruiser$/;

module.exports = {
  hooks: {
    readPackage(pkg) {
      if (linterPackages.test(pkg.name) && pkg.peerDependencies?.typescript) {
        delete pkg.peerDependencies.typescript;
        pkg.dependencies = { ...pkg.dependencies, typescript: '6.0.3' };
      }
      if (compilerApiPackages.test(pkg.name)) {
        pkg.dependencies = { ...pkg.dependencies, typescript: '6.0.3' };
      }
      return pkg;
    },
  },
};
