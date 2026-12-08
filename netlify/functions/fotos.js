// Fotos de la tienda en Cloudflare R2 (solo para el administrador): subir, borrar y pasar las fotos viejas desde Supabase.
// Variable extra en Netlify: ADMIN_CORREO = correo(s) del administrador, separados por coma.
const { env, json, sb } = require("./_lib");
const { subirR2, borrarR2, claveDe } = require("./_r2");

const TIPOS = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };
const VIEJA = "/storage/v1/object/public/fotos/";

// Devuelve "" si es el administrador; si no, el motivo (para que el panel diga qué falta).
async function motivoNoAdmin(event) {
  const t = String((event.headers || {}).authorization || (event.headers || {}).Authorization || "").replace(/^Bearer\s+/i, "");
  if (!t) return "No llegó tu sesión. Cierra sesión y vuelve a entrar al panel.";
  const permitidos = env("ADMIN_CORREO").toLowerCase().split(/[,;\s]+/).filter(Boolean);
  if (!permitidos.length) return "Falta la variable ADMIN_CORREO en Netlify (y hacer un despliegue nuevo).";
  const base = env("SUPABASE_URL").replace(/\/+$/, ""), key = env("SUPABASE_SERVICE_KEY");
  if (!base || !key) return "Faltan SUPABASE_URL o SUPABASE_SERVICE_KEY en Netlify.";
  const r = await fetch(`${base}/auth/v1/user`, { headers: { apikey: key, Authorization: "Bearer " + t } });
  if (!r.ok) return `Supabase no aceptó tu sesión (${r.status}). Cierra sesión y entra de nuevo; si sigue, revisa SUPABASE_URL y SUPABASE_SERVICE_KEY.`;
  const mail = String((await r.json()).email || "").toLowerCase();
  return permitidos.includes(mail) ? "" : `Tu correo (${mail}) no está en ADMIN_CORREO de Netlify.`;
}

// Pasa a R2 hasta "max" fotos que todavía están en Supabase (productos y banners). Se llama varias veces hasta que "quedan" sea 0.
async function migrar(max) {
  let hechas = 0, quedan = 0;
  const pasar = async url => {
    const limpia = String(url).split("#")[0], frag = String(url).includes("#") ? "#" + String(url).split("#")[1] : "";
    const ruta = limpia.split(VIEJA)[1]; if (!ruta) return url;
    const r = await fetch(limpia); if (!r.ok) throw new Error("No se pudo leer " + limpia + " (" + r.status + ")");
    const tipo = (r.headers.get("content-type") || "image/webp").split(";")[0];
    return (await subirR2(decodeURIComponent(ruta), Buffer.from(await r.arrayBuffer()), tipo)) + frag;
  };
  const prods = await sb("productos?select=id,imgs&order=id.asc");
  for (const p of prods) {
    const imgs = p.imgs || [], pend = imgs.filter(u => String(u).includes(VIEJA));
    if (!pend.length) continue;
    if (hechas >= max) { quedan += pend.length; continue; }
    const nuevas = [...imgs];
    for (let i = 0; i < nuevas.length; i++) if (String(nuevas[i]).includes(VIEJA)) {
      if (hechas >= max) { quedan++; continue; }
      nuevas[i] = await pasar(nuevas[i]); hechas++;
    }
    await sb(`productos?id=eq.${p.id}`, { method: "PATCH", prefer: "return=minimal", body: { imgs: nuevas } });
  }
  try {
    const bans = await sb("banners?select=id,img&order=id.asc");
    for (const b of bans) {
      if (!String(b.img || "").includes(VIEJA)) continue;
      if (hechas >= max) { quedan++; continue; }
      const u = await pasar(b.img); hechas++;
      await sb(`banners?id=eq.${b.id}`, { method: "PATCH", prefer: "return=minimal", body: { img: u } });
    }
  } catch (e) { console.warn("banners:", e.message); }
  return { hechas, quedan };
}

exports.handler = async event => {
  if (event.httpMethod !== "POST") return json(405, { error: "Método no permitido" });
  try {
    const motivo = await motivoNoAdmin(event);
    if (motivo) return json(401, { error: motivo });
    let d; try { d = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Datos inválidos." }); }

    if (d.accion === "subir") {
      const nombre = String(d.nombre || ""), ext = TIPOS[d.tipo];
      if (!ext || !/^[A-Za-z0-9][A-Za-z0-9._-]{2,80}$/.test(nombre) || !nombre.toLowerCase().endsWith("." + ext)) return json(400, { error: "Foto inválida." });
      const buf = Buffer.from(String(d.datos || ""), "base64");
      if (!buf.length || buf.length > 4.5 * 1024 * 1024) return json(400, { error: "La foto está vacía o pesa demasiado." });
      return json(200, { url: await subirR2(nombre, buf, d.tipo) });
    }
    if (d.accion === "borrar") {
      const claves = (Array.isArray(d.urls) ? d.urls : []).slice(0, 50).map(claveDe).filter(Boolean);
      for (const k of claves) await borrarR2(k);
      return json(200, { borradas: claves.length });
    }
    if (d.accion === "migrar") return json(200, await migrar(Math.min(6, Math.max(1, +d.max || 4))));
    return json(400, { error: "Acción desconocida." });
  } catch (e) {
    console.error("fotos:", e);
    return json(500, { error: String(e.message || "Error al guardar la foto").slice(0, 300) });
  }
};
