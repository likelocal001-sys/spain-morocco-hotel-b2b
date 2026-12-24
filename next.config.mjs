/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  // OCR of scanned or photographed invoices runs on the server (lib/invoice-text.ts): Tesseract loads its worker
  // and language files from disk, and the PDF page renderer is a native module.
  serverExternalPackages: ['tesseract.js', 'tesseract.js-core', '@napi-rs/canvas'],
  outputFileTracingIncludes: {
    '/api/invoice/read': [
      './node_modules/@tesseract.js-data/{spa,fra,por,eng}/4.0.0_best_int/*.traineddata.gz',
      './node_modules/tesseract.js/**/*',
      './node_modules/tesseract.js-core/**/*',
      './node_modules/.pnpm/tesseract.js*/node_modules/**/*',
    ],
  },
}

export default nextConfig
