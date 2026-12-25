// A no-op stand-in for the `debug` package, which stdlib's `ellipj` requires
// for a warning log. rollup.config.mjs maps `debug` here so the bundle ships
// neither `debug` nor `ms` (ticket 1251).
module.exports = function createDebug() {
  return function debug() {};
};
