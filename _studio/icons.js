const shapes = {
  home: "M3 10 12 3 21 10V21H15V14H9V21H3Z",
  search: "M17 17 22 22M18 10a8 8 0 1 1-16 0a8 8 0 1 1 16 0",
  grid: "M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 14H21V21H14Z",
  list: "M3 5H5M9 5H21M3 12H5M9 12H21M3 19H5M9 19H21",
  pen: "M4 16 17 3 21 7 8 20 3 21ZM14 6 18 10",
  plus: "M12 3V21M3 12H21",
  person: "M4 21Q4 10 12 14Q20 10 20 21ZM16 7a4 4 0 1 1-8 0a4 4 0 1 1 8 0",
  image:
    "M3 3H21V21H3ZM3 17 9 11 14 16 17 13 21 17M16 8a1 1 0 1 1-2 0a1 1 0 1 1 2 0",
  back: "M20 12H4L11 5M4 12 11 19",
  first: "M11 6 5 12l6 6M19 6l-6 6 6 6",
  previous: "M15 6 9 12l6 6",
  next: "M9 6l6 6-6 6",
  last: "M5 6l6 6-6 6M13 6l6 6-6 6",
  menu: "M3 5H21M3 12H21M3 19H21",
  split: "M2 5H22V19H2ZM12 5V19",
  folder: "M2 5H9L12 8H22V20H2Z",
  link: "M10 14 14 10M9 8 12 5Q19-1 22 7Q22 10 17 14M15 16 12 19Q5 25 2 17Q2 14 7 10",
  tag: "M3 3H12L22 13 13 22 3 12ZM8 8h.2",
};
export const glyph = (k) =>
  '<svg class="glyph" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  shapes[k] +
  '"/></svg>';
