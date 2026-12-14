// What counts as a raw colour in a CSS value, shared by the Stylelint rule (CSS files) and the ESLint rule
// (style props in TSX), so both mean the same thing. Pure: no Stylelint or ESLint import.
import valueParser from 'postcss-value-parser';

const COLOUR_FUNCTIONS = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color']);
const NAMED = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue ' +
  'chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta ' +
  'darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink ' +
  'deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey ' +
  'honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow ' +
  'lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime ' +
  'limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen ' +
  'mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid ' +
  'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue ' +
  'saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle ' +
  'tomato turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '));

// Named colours are only read as colours in properties that take one, so `animation: red` or `grid-area: tan` is not flagged.
const COLOUR_PROPERTY = /color|background|border|outline|shadow|fill|stroke|filter|mask|gradient|text-decoration|column-rule|^--/i;

/** The raw colours in one declaration value, in order. */
export function rawColours(prop, value) {
  const found = [];
  const named = COLOUR_PROPERTY.test(prop);
  valueParser(value).walk((node) => {
    if (node.type === 'function') {
      const name = node.value.toLowerCase();
      if (name === 'url') return false;
      if (COLOUR_FUNCTIONS.has(name)) {
        found.push(valueParser.stringify(node));
        return false;
      }
    } else if (node.type === 'word') {
      if (/^#[0-9a-f]{3,8}$/i.test(node.value) || (named && NAMED.has(node.value.toLowerCase()))) found.push(node.value);
    }
    return undefined;
  });
  return found;
}

