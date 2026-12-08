// Cloudflare R2 (compatible con S3): subir y borrar fotos desde el servidor, firmando la petición (AWS Signature V4).
// Variables de Netlify: R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PUBLIC_URL
const crypto = require("crypto");
const hmac = (k, s) => crypto.createHmac("sha256", k).update(s, "utf8").digest();
const sha = d => crypto.createHash("sha256").update(d).digest("hex");
const ECODE = s => encodeURIComponent(s).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());

// Devuelve los encabezados firmados. "extra" = encabezados adicionales que también se firman (en minúsculas).
function firmar({ metodo, host, ruta, cuerpoHash, extra = {}, accessKey, secretKey, region = "auto", servicio = "s3", fecha = new Date() }) {
  const amz = fecha.toISOString().replace(/[:-]|\.\d{3}/g, ""), dia = amz.slice(0, 8);
  const h = { host, "x-amz-content-sha256": cuerpoHash, "x-amz-date": amz, ...extra };
  const nombres = Object.keys(h).sort();
  const canonicoH = nombres.map(n => `${n}:${String(h[n]).trim()}\n`).join(""), firmados = nombres.join(";");
  const canonica = [metodo, ruta.split("/").map(ECODE).join("/"), "", canonicoH, firmados, cuerpoHash].join("\n");
  const alcance = `${dia}/${region}/${servicio}/aws4_request`;
  const porFirmar = ["AWS4-HMAC-SHA256", amz, alcance, sha(canonica)].join("\n");
  const kf = hmac(hmac(hmac(hmac("AWS4" + secretKey, dia), region), servicio), "aws4_request");
  const firma = crypto.createHmac("sha256", kf).update(porFirmar, "utf8").digest("hex");
  return { ...h, Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${alcance}, SignedHeaders=${firmados}, Signature=${firma}` };
}

const cfg = () => {
  const e = k => (process.env[k] || "").trim();
  const c = { cuenta: e("R2_ACCOUNT_ID"), bucket: e("R2_BUCKET"), ak: e("R2_ACCESS_KEY_ID"), sk: e("R2_SECRET_ACCESS_KEY"), pub: e("R2_PUBLIC_URL").replace(/\/+$/, "") };
  if (!c.cuenta || !c.bucket || !c.ak || !c.sk || !c.pub) throw new Error("Faltan variables de R2 en Netlify (R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PUBLIC_URL)");
  return c;
};
const urlPublica = clave => `${cfg().pub}/${clave}`;
const claveDe = url => { const p = cfg().pub + "/"; return String(url).startsWith(p) ? String(url).slice(p.length).split("#")[0] : ""; };

async function subirR2(clave, buffer, tipo) {
  const c = cfg(), host = `${c.cuenta}.r2.cloudflarestorage.com`, ruta = `/${c.bucket}/${clave}`;
  const cache = "public, max-age=31536000, immutable";   // las fotos nunca cambian de nombre: el navegador las guarda un año
  const hd = firmar({ metodo: "PUT", host, ruta, cuerpoHash: sha(buffer), extra: { "content-type": tipo, "cache-control": cache }, accessKey: c.ak, secretKey: c.sk });
  const r = await fetch(`https://${host}${ruta.split("/").map(ECODE).join("/")}`, { method: "PUT", headers: hd, body: buffer });
  if (!r.ok) throw new Error("R2 " + r.status + ": " + (await r.text()).slice(0, 300));
  return urlPublica(clave);
}
async function borrarR2(clave) {
  const c = cfg(), host = `${c.cuenta}.r2.cloudflarestorage.com`, ruta = `/${c.bucket}/${clave}`;
  const hd = firmar({ metodo: "DELETE", host, ruta, cuerpoHash: sha(""), accessKey: c.ak, secretKey: c.sk });
  const r = await fetch(`https://${host}${ruta.split("/").map(ECODE).join("/")}`, { method: "DELETE", headers: hd });
  if (!r.ok && r.status !== 404) throw new Error("R2 " + r.status);
}
module.exports = { firmar, subirR2, borrarR2, urlPublica, claveDe, cfg };
