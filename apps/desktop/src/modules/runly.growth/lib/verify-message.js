// Plain-language result of "Verificar conexion". The SDK reports a small hello (state + origin) even when it
// is not allowed to track, so we can tell "never loaded" apart from "loaded but blocked".
const STATE_TEXT = {
  dnt: "El script cargó, pero el navegador tiene activado «No rastrear», así que no envía datos. Prueba con otro navegador o desactívalo.",
  consent_denied: "El script cargó, pero el visitante rechazó el consentimiento de analítica.",
  consent_required: "El script cargó, pero la analítica espera el consentimiento del visitante.",
  off: "El script cargó, pero la analítica de este sitio está apagada en Runly.",
  unavailable: "El script cargó, pero no pudo leer la configuración del sitio en Runly.",
};

export function describeVerification(result) {
  if (result?.verified) {
    return { kind: "success", message: "Sitio verificado: ya estamos recibiendo datos." };
  }
  const ping = result?.diagnostic;
  if (!ping) {
    return {
      kind: "info",
      message:
        "Aún no sabemos nada de ese sitio: el script no ha cargado. Verifica que el snippet esté publicado y que la política de seguridad (CSP) del sitio permita este servidor.",
    };
  }
  if (ping.originAllowed === false) {
    return {
      kind: "info",
      message: `El script cargó desde ${ping.origin || "otro origen"}, pero ese origen no coincide con el dominio configurado del sitio, así que Runly rechaza sus eventos. Edita el sitio y corrige el dominio.`,
    };
  }
  if (ping.state === "tracking") {
    return {
      kind: "info",
      message: "El script cargó y está listo. Navega una página del sitio y vuelve a verificar en unos segundos.",
    };
  }
  return { kind: "info", message: STATE_TEXT[ping.state] ?? "El script cargó, pero aún no hay eventos." };
}
