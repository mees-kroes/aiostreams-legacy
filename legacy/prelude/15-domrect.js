// DOMRect, DOMRectReadOnly and ClientRect.prototype.{x, y}: native from Chrome 61.
// Chromium 56 returns ClientRect (left/top/right/bottom/width/height, no x/y) from
// getBoundingClientRect() and has no DOMRect constructor. lib/input/focus.ts checks
// `el instanceof DOMRect` and reads `.x`/`.y`, so Symbol.hasInstance also recognizes
// native ClientRect instances.

(function () {
  'use strict';

  var clientRectProto =
    typeof ClientRect === 'function' && ClientRect.prototype ? ClientRect.prototype : null;

  if (clientRectProto) {
    if (!('x' in clientRectProto)) {
      Object.defineProperty(clientRectProto, 'x', {
        configurable: true,
        enumerable: true,
        get: function () {
          return this.left;
        }
      });
    }
    if (!('y' in clientRectProto)) {
      Object.defineProperty(clientRectProto, 'y', {
        configurable: true,
        enumerable: true,
        get: function () {
          return this.top;
        }
      });
    }
    if (!('toJSON' in clientRectProto)) {
      clientRectProto.toJSON = function toJSON() {
        return {
          x: this.x,
          y: this.y,
          width: this.width,
          height: this.height,
          top: this.top,
          right: this.right,
          bottom: this.bottom,
          left: this.left
        };
      };
    }
  }

  function toNum(value) {
    return value === undefined ? 0 : Number(value);
  }

  if (typeof window.DOMRectReadOnly !== 'function') {
    var DOMRectReadOnly = function DOMRectReadOnly(x, y, width, height) {
      if (!DOMRectReadOnly.prototype.isPrototypeOf(this)) {
        throw new TypeError("Failed to construct 'DOMRectReadOnly': Please use the 'new' operator");
      }
      Object.defineProperties(this, {
        _x: { value: toNum(x), writable: true, configurable: true },
        _y: { value: toNum(y), writable: true, configurable: true },
        _width: { value: toNum(width), writable: true, configurable: true },
        _height: { value: toNum(height), writable: true, configurable: true }
      });
    };

    Object.defineProperties(DOMRectReadOnly.prototype, {
      x: {
        configurable: true,
        enumerable: true,
        get: function () {
          return this._x;
        }
      },
      y: {
        configurable: true,
        enumerable: true,
        get: function () {
          return this._y;
        }
      },
      width: {
        configurable: true,
        enumerable: true,
        get: function () {
          return this._width;
        }
      },
      height: {
        configurable: true,
        enumerable: true,
        get: function () {
          return this._height;
        }
      },
      top: {
        configurable: true,
        enumerable: true,
        get: function () {
          var y = this.y;
          return Math.min(y, y + this.height);
        }
      },
      bottom: {
        configurable: true,
        enumerable: true,
        get: function () {
          var y = this.y;
          return Math.max(y, y + this.height);
        }
      },
      left: {
        configurable: true,
        enumerable: true,
        get: function () {
          var x = this.x;
          return Math.min(x, x + this.width);
        }
      },
      right: {
        configurable: true,
        enumerable: true,
        get: function () {
          var x = this.x;
          return Math.max(x, x + this.width);
        }
      }
    });

    DOMRectReadOnly.prototype.toJSON = function toJSON() {
      return {
        x: this.x,
        y: this.y,
        width: this.width,
        height: this.height,
        top: this.top,
        right: this.right,
        bottom: this.bottom,
        left: this.left
      };
    };

    DOMRectReadOnly.fromRect = function fromRect(other) {
      var o = other || {};
      var Ctor = typeof this === 'function' ? this : DOMRectReadOnly;
      return new Ctor(o.x, o.y, o.width, o.height);
    };

    if (typeof Symbol === 'function' && Symbol.hasInstance) {
      Object.defineProperty(DOMRectReadOnly, Symbol.hasInstance, {
        configurable: true,
        value: function (value) {
          if (!value || typeof value !== 'object') return false;
          if (DOMRectReadOnly.prototype.isPrototypeOf(value)) return true;
          if (clientRectProto && clientRectProto.isPrototypeOf(value)) return true;
          return false;
        }
      });
    }

    window.DOMRectReadOnly = DOMRectReadOnly;
  }

  if (typeof window.DOMRect !== 'function') {
    var BaseReadOnly = window.DOMRectReadOnly;
    var DOMRect = function DOMRect(x, y, width, height) {
      if (!DOMRect.prototype.isPrototypeOf(this)) {
        throw new TypeError("Failed to construct 'DOMRect': Please use the 'new' operator");
      }
      BaseReadOnly.call(this, x, y, width, height);
    };

    DOMRect.prototype = Object.create(BaseReadOnly.prototype);
    DOMRect.prototype.constructor = DOMRect;

    Object.defineProperties(DOMRect.prototype, {
      x: {
        configurable: true,
        enumerable: true,
        get: function () {
          return this._x;
        },
        set: function (value) {
          this._x = Number(value);
        }
      },
      y: {
        configurable: true,
        enumerable: true,
        get: function () {
          return this._y;
        },
        set: function (value) {
          this._y = Number(value);
        }
      },
      width: {
        configurable: true,
        enumerable: true,
        get: function () {
          return this._width;
        },
        set: function (value) {
          this._width = Number(value);
        }
      },
      height: {
        configurable: true,
        enumerable: true,
        get: function () {
          return this._height;
        },
        set: function (value) {
          this._height = Number(value);
        }
      }
    });

    DOMRect.fromRect = function fromRect(other) {
      var o = other || {};
      var Ctor = typeof this === 'function' ? this : DOMRect;
      return new Ctor(o.x, o.y, o.width, o.height);
    };

    if (typeof Symbol === 'function' && Symbol.hasInstance) {
      Object.defineProperty(DOMRect, Symbol.hasInstance, {
        configurable: true,
        value: function (value) {
          if (!value || typeof value !== 'object') return false;
          if (DOMRect.prototype.isPrototypeOf(value)) return true;
          if (clientRectProto && clientRectProto.isPrototypeOf(value)) return true;
          return false;
        }
      });
    }

    window.DOMRect = DOMRect;
  }
})();
