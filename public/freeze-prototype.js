/*
 * Freezes Object.prototype before any app code runs, so nothing can pollute
 * it. Loaded as the first script of index.html, in the desktop app and in the
 * browser preview alike.
 *
 * A plain Object.freeze(Object.prototype), as Tauri's freezePrototype does,
 * also breaks innocent code. Assigning a property that an object inherits
 * from a frozen prototype throws in strict mode, even on an object that is
 * not frozen (the "override mistake"). d3-color, loaded by the canvas, does
 * `prototype.constructor = constructor` on an object literal and crashed.
 *
 * So each data property of Object.prototype (constructor, toString, ...)
 * becomes a getter and a setter before the freeze, as in SES. The getter
 * returns the original value. The setter creates an own property on the
 * object being assigned to, never on Object.prototype. Assigning to
 * Object.prototype itself still throws, and new properties cannot be added.
 */
(function () {
  "use strict";
  var proto = Object.prototype;
  if (Object.isFrozen(proto)) return;
  var defineProperty = Object.defineProperty;
  var getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
  var hasOwn = Object.prototype.hasOwnProperty;
  var names = Object.getOwnPropertyNames(proto);

  function tame(name, value, enumerable) {
    defineProperty(proto, name, {
      get: function () {
        return value;
      },
      set: function (next) {
        if (this === proto) {
          throw new TypeError("Cannot assign to read only property '" + name + "' of Object.prototype");
        }
        // Reached through Reflect.set or a proxy with an object that
        // already has its own property: assign it normally.
        if (hasOwn.call(this, name)) {
          this[name] = next;
          return;
        }
        defineProperty(this, name, { value: next, writable: true, enumerable: true, configurable: true });
      },
      enumerable: enumerable,
      configurable: false,
    });
  }

  for (var i = 0; i < names.length; i++) {
    var desc = getOwnPropertyDescriptor(proto, names[i]);
    // __proto__ is already an accessor; the freeze below covers it.
    if (desc && "value" in desc && desc.configurable) tame(names[i], desc.value, desc.enumerable);
  }
  Object.freeze(proto);
})();
