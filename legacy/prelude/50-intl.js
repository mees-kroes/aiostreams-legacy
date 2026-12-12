// Intl formatters Chromium 56 / 63 lack. The app builds them while rendering, so
// a missing one throws and React unmounts the page. These keep pages working
// with plain output; text is English or neutral, not localized.

(function () {
  if (typeof Intl !== 'object') return;

  // Intl.PluralRules: native from Chrome 63. English cardinal & ordinal rules.
  if (!Intl.PluralRules) {
    var PluralRules = function PluralRules(locales, options) {
      this.options = options || {};
    };
    PluralRules.prototype.select = function (value) {
      var n = Math.abs(Number(value));
      if (this.options.type === 'ordinal') {
        if (n !== Math.floor(n)) return 'other';
        var mod100 = n % 100;
        if (mod100 === 11 || mod100 === 12 || mod100 === 13) return 'other';
        var mod10 = n % 10;
        if (mod10 === 1) return 'one';
        if (mod10 === 2) return 'two';
        if (mod10 === 3) return 'few';
        return 'other';
      }
      return n === 1 ? 'one' : 'other';
    };
    PluralRules.prototype.resolvedOptions = function () {
      var type = this.options.type === 'ordinal' ? 'ordinal' : 'cardinal';
      return {
        locale: 'en',
        type: type,
        minimumIntegerDigits: this.options.minimumIntegerDigits || 1,
        minimumFractionDigits: this.options.minimumFractionDigits || 0,
        maximumFractionDigits:
          this.options.maximumFractionDigits !== undefined ? this.options.maximumFractionDigits : 3,
        pluralCategories: type === 'ordinal' ? ['one', 'two', 'few', 'other'] : ['one', 'other']
      };
    };
    PluralRules.supportedLocalesOf = function (locales) {
      if (locales === undefined) return [];
      var list = typeof locales === 'string' ? [locales] : Array.from(locales);
      return list.length ? ['en'] : [];
    };
    Intl.PluralRules = PluralRules;
  }

  // Intl.RelativeTimeFormat: native from Chrome 71. English output.
  if (!Intl.RelativeTimeFormat) {
    var AUTO_WORDS = {
      day: { '-1': 'yesterday', '0': 'today', '1': 'tomorrow' },
      week: { '-1': 'last week', '0': 'this week', '1': 'next week' },
      month: { '-1': 'last month', '0': 'this month', '1': 'next month' },
      year: { '-1': 'last year', '0': 'this year', '1': 'next year' },
    };
    var SHORT_UNITS = {
      second: 'sec.',
      minute: 'min.',
      hour: 'hr.',
      day: 'day',
      week: 'wk.',
      month: 'mo.',
      year: 'yr.',
    };

    var RelativeTimeFormat = function RelativeTimeFormat(locales, options) {
      this.options = options || {};
    };
    RelativeTimeFormat.prototype.format = function (value, unit) {
      var name = String(unit).replace(/s$/, '');
      var amount = Number(value);
      var words = AUTO_WORDS[name];
      if (this.options.numeric === 'auto' && words && words[String(amount)]) {
        return words[String(amount)];
      }
      var size = Math.abs(amount);
      var label = name;
      if (this.options.style === 'short' || this.options.style === 'narrow') {
        label = SHORT_UNITS[name] || name;
      } else if (size !== 1) {
        label = name + 's';
      }
      var text = size + ' ' + label;
      return amount < 0 || Object.is(amount, -0) ? text + ' ago' : 'in ' + text;
    };
    RelativeTimeFormat.prototype.resolvedOptions = function () {
      return { locale: 'en', style: this.options.style || 'long', numeric: this.options.numeric || 'always' };
    };
    RelativeTimeFormat.supportedLocalesOf = function () {
      return ['en'];
    };
    Intl.RelativeTimeFormat = RelativeTimeFormat;
  }

  // Intl.ListFormat: native from Chrome 72. Joins with commas, which reads
  // right in every language, instead of a localized "and".
  if (!Intl.ListFormat) {
    var ListFormat = function ListFormat(locales, options) {
      this.options = options || {};
    };
    ListFormat.prototype.format = function (list) {
      return Array.from(list || []).join(', ');
    };
    ListFormat.prototype.formatToParts = function (list) {
      var parts = [];
      Array.from(list || []).forEach(function (item, index) {
        if (index > 0) parts.push({ type: 'literal', value: ', ' });
        parts.push({ type: 'element', value: String(item) });
      });
      return parts;
    };
    ListFormat.supportedLocalesOf = function () {
      return ['en'];
    };
    Intl.ListFormat = ListFormat;
  }

  // Intl.DisplayNames: native from Chrome 81. Knows no names: answers the
  // code itself, or undefined with { fallback: 'none' }, as the spec does for
  // an unknown code. Callers already fall back to their own names.
  if (!Intl.DisplayNames) {
    var DisplayNames = function DisplayNames(locales, options) {
      if (!options || !options.type) throw new TypeError('Intl.DisplayNames needs a type');
      this.options = options;
    };
    DisplayNames.prototype.of = function (code) {
      if (this.options.fallback === 'none') return undefined;
      return String(code);
    };
    DisplayNames.prototype.resolvedOptions = function () {
      return { locale: 'en', type: this.options.type, fallback: this.options.fallback || 'code' };
    };
    DisplayNames.supportedLocalesOf = function () {
      return ['en'];
    };
    Intl.DisplayNames = DisplayNames;
  }

  // Intl.Segmenter: native from Chrome 87. Grapheme mode only, roughly: code
  // points, with joiners, variation selectors, skin tones, combining marks
  // and flag pairs kept on the character before them.
  if (!Intl.Segmenter) {
    var isExtender = function (code) {
      return (
        code === 0x200d ||
        (code >= 0xfe00 && code <= 0xfe0f) ||
        (code >= 0x1f3fb && code <= 0x1f3ff) ||
        (code >= 0x0300 && code <= 0x036f) ||
        (code >= 0x20d0 && code <= 0x20ff) ||
        (code >= 0xe0020 && code <= 0xe007f)
      );
    };
    var isRegionalIndicator = function (code) {
      return code >= 0x1f1e6 && code <= 0x1f1ff;
    };

    var graphemes = function (text) {
      var chars = Array.from(text);
      var out = [];
      var index = 0;
      for (var i = 0; i < chars.length; i++) {
        var code = chars[i].codePointAt(0);
        var last = out[out.length - 1];
        var afterJoiner = last && last.segment.charCodeAt(last.segment.length - 1) === 0x200d;
        var flagPair = last && last.flagHalf && isRegionalIndicator(code);
        if (last && (isExtender(code) || afterJoiner || flagPair)) {
          last.segment += chars[i];
          last.flagHalf = false;
        } else {
          out.push({ segment: chars[i], index: index, flagHalf: isRegionalIndicator(code) });
        }
        index += chars[i].length;
      }
      return out.map(function (part) {
        return { segment: part.segment, index: part.index, input: text };
      });
    };

    var Segmenter = function Segmenter(locales, options) {
      this.options = options || {};
    };
    Segmenter.prototype.segment = function (input) {
      var text = String(input);
      var parts = graphemes(text);
      var segments = {
        containing: function (at) {
          var position = at === undefined ? 0 : Number(at);
          for (var i = 0; i < parts.length; i++) {
            if (position >= parts[i].index && position < parts[i].index + parts[i].segment.length) return parts[i];
          }
          return undefined;
        },
      };
      segments[Symbol.iterator] = function () {
        return parts[Symbol.iterator]();
      };
      return segments;
    };
    Segmenter.prototype.resolvedOptions = function () {
      return { locale: 'en', granularity: this.options.granularity || 'grapheme' };
    };
    Segmenter.supportedLocalesOf = function () {
      return ['en'];
    };
    Intl.Segmenter = Segmenter;
  }
})();
