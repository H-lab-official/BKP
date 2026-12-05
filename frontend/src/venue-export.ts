export async function exportVenue(
  svg: SVGSVGElement,
  format: "png" | "pdf",
  name: string,
) {
  await document.fonts.ready;
  const { width, height } = svg.viewBox.baseVal;
  const scale = Math.min(3, 3600 / Math.max(width, height));
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));
  copy.setAttribute("font-family", "Arial, sans-serif");
  copy.removeAttribute("class");
  copy.removeAttribute("style");
  copy
    .querySelector('[data-testid="venue-camera"], [data-venue-camera]')
    ?.removeAttribute("transform");
  const source = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(copy)], {
      type: "image/svg+xml;charset=utf-8",
    }),
  );
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("สร้างภาพผังไม่สำเร็จ");
    context.fillStyle = "#111b29";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (v) => (v ? resolve(v) : reject(new Error("ส่งออกภาพไม่สำเร็จ"))),
        "image/png",
      ),
    );
    let output = png;
    if (format === "pdf") {
      const { PDFDocument } = await import("pdf-lib");
      const doc = await PDFDocument.create();
      const picture = await doc.embedPng(await png.arrayBuffer());
      const page = doc.addPage([1190.55, 841.89]);
      const fit = Math.min(1150.55 / width, 801.89 / height);
      page.drawImage(picture, {
        x: (1190.55 - width * fit) / 2,
        y: (841.89 - height * fit) / 2,
        width: width * fit,
        height: height * fit,
      });
      doc.setTitle(name);
      output = new Blob([new Uint8Array(await doc.save())], {
        type: "application/pdf",
      });
    }
    const url = URL.createObjectURL(output);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } finally {
    URL.revokeObjectURL(source);
  }
}
