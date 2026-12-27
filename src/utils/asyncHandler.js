'use strict';

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function wrapRouter(router) {
  for (const layer of router.stack || []) {
    if (layer.route) {
      for (const routeLayer of layer.route.stack) {
        const original = routeLayer.handle;
        if (original && original.length < 4) {
          routeLayer.handle = asyncHandler(original);
        }
      }
    } else if (layer.handle && layer.handle.length < 4 && layer.name !== 'router') {
      layer.handle = asyncHandler(layer.handle);
    }
  }
  return router;
}

module.exports = { asyncHandler, wrapRouter };
