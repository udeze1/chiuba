// Same pattern as global.css.d.ts — Metro resolves these at bundle time
// (require("./x.png") becomes a resolved asset id number), but nothing in
// this project previously declared their TypeScript module shape.
declare module "*.png" {
  const value: number;
  export default value;
}
declare module "*.jpg" {
  const value: number;
  export default value;
}
