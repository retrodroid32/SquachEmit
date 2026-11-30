// Remember which USB serial port the user picked, so CONNECT can reopen it
// without the browser's port chooser. Pure functions: no DOM, no serial.
// Web Serial only exposes USB vendor/product IDs, so a remembered port is
// reused only when exactly one already-permitted, free port matches; two
// identical USB adapters always go back to the chooser.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SquachPortMemory = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function infoOf(port) {
    let info = {};
    try { info = (port && typeof port.getInfo === 'function' && port.getInfo()) || {}; } catch (_) {}
    const vid = Number.isInteger(info.usbVendorId) ? info.usbVendorId : null;
    const pid = Number.isInteger(info.usbProductId) ? info.usbProductId : null;
    return vid === null || pid === null ? null : {usbVendorId: vid, usbProductId: pid};
  }
  function load(storage, key) {
    try {
      const v = JSON.parse(storage.getItem(key) || 'null');
      return v && Number.isInteger(v.usbVendorId) && Number.isInteger(v.usbProductId) ? v : null;
    } catch (_) { return null; }
  }
  function save(storage, key, port) {
    const info = infoOf(port);
    try { if (info) storage.setItem(key, JSON.stringify(info)); else storage.removeItem(key); } catch (_) {}
    return info;
  }
  function forget(storage, key) { try { storage.removeItem(key); } catch (_) {} }
  // ports: navigator.serial.getPorts(); inUse: ports already open elsewhere.
  function choose(ports, saved, inUse) {
    if (!saved || !Array.isArray(ports)) return null;
    const busy = new Set(inUse || []);
    const matches = ports.filter(p => !busy.has(p)).filter(p => {
      const info = infoOf(p);
      return info && info.usbVendorId === saved.usbVendorId && info.usbProductId === saved.usbProductId;
    });
    return matches.length === 1 ? matches[0] : null;
  }
  function describe(saved) {
    if (!saved) return '';
    const hex = n => n.toString(16).toUpperCase().padStart(4, '0');
    return `USB ${hex(saved.usbVendorId)}:${hex(saved.usbProductId)}`;
  }
  return {infoOf, load, save, forget, choose, describe};
});
