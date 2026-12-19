/** The patch that the editor starts with. */
export const initialCode = `const cutoff = createParam(20, 20000, 1000);
const z = createZbuf();

const w = 2 * pi * cutoff / samplerate;
const g = w / (1 + w);

const y = z.read() + g * (in[0] - z.read());
z.write(y);
out[0] = y;
`
