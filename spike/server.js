// Throwaway spike server: static files only.
const http = require("http");
const fs = require("fs");
const path = require("path");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const files = {
  "/": "index.html",
  "/spike.js": "spike.js",
  "/konva.min.js": "node_modules/konva/konva.min.js",
};
http
  .createServer((req, res) => {
    const rel = files[req.url.split("?")[0]];
    if (!rel) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": types[path.extname(rel)] });
    fs.createReadStream(path.join(__dirname, rel)).pipe(res);
  })
  .listen(process.env.PORT || 3105, "0.0.0.0", () => console.log("spike on", process.env.PORT || 3105));
