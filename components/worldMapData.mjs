// Offline dot-matrix world map generated from public-domain Natural Earth 110m land polygons.
// Equirectangular projection cropped to latitudes [-56.0°, 78.0°] (omits Antarctica).

export const MAP_COLS = 108;
export const MAP_ROWS = 40;
export const MAP_LAT_MIN = -56.0;
export const MAP_LAT_MAX = 78.0;
export const MAP_LON_MIN = -180.0;
export const MAP_LON_MAX = 180.0;

// Each row is a 108-bit mask encoded as 27 hex digits (MSB = column 0, -180°).
export const MAP_LAND_HEX_ROWS = [
  "00007cfc7fff002001607f01a00",
  "0000fcde07fe00000217fff8e00",
  "0fffffffc3fe001f83fffffffff",
  "effffff9e3f1c03ffffffffffff",
  "0fffffe9e3c080fffffffffffff",
  "07bfffc3a00001f7fffffffffb8",
  "0203fff9f0000cefffffffff060",
  "0001fffff8001dffffffffff840",
  "0000fffffc000fffffffffff800",
  "0000fffff00007ffffffffff000",
  "0000ffff80001f7e3ffffffcc00",
  "00007fff00001cabfbfffff8800",
  "00007ffe00000f81ffffffeb000",
  "00001ffc00001fc8ffffffe4000",
  "00001ffc00001fffffffffe0000",
  "00000f8400003ffffbffffc0000",
  "0000038600007fffff1fff80000",
  "010003f180007fffbf0f3c00000",
  "000000f800007fffdc0e3e20000",
  "0000001800007ffff00c1e30000",
  "0000000ff0003ffff8040450000",
  "00000003fc001ffff80008d0000",
  "00000003fe00007ff00019c0000",
  "00000003ff0000ffe00009e8000",
  "00000003ffe0007fc0000da3d00",
  "00000003fff0003fc0000320e40",
  "00000003ffe0003fc0000000000",
  "00000001ffe0003fc800000e800",
  "00000000ffc0007fd800001fc01",
  "000000007fc0003f9800007fe10",
  "000000007f80003f900000fff00",
  "00000000ff00001f000000fff00",
  "00000000fe00001e000000fff00",
  "00000000fc00001c00000063f00",
  "00000000f800000000000000e02",
  "00000000e000000000000000606",
  "00000001e00000000000000000c",
  "00000001c000000000000000000",
  "00000001c000000000000000000",
  "00000000c000000000000000000",
];
