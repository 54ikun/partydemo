import field from './field.json' with { type: 'json' };

const {columns,rows,size} = field;
export const halfWidth = (columns-1)*size/2;
export const halfDepth = (rows-1)*size/2;
export const centerX = index => index%columns*size-halfWidth;
export const centerZ = index => Math.floor(index/columns)*size-halfDepth;
export const cellAt = (x,z) => Math.round((z+halfDepth)/size)*columns + Math.round((x+halfWidth)/size);

// Walk the perimeter from the bottom midpoint, counting each corner once.
export function spawnCell(slot,count) {
  const w=columns-1, h=rows-1, perimeter=2*(w+h);
  const step=(w/2+Math.round(perimeter*slot/count))%perimeter;
  if (step<w) return h*columns+w-step;
  if (step<w+h) return (w+h-step)*columns;
  if (step<2*w+h) return step-w-h;
  return (step-2*w-h)*columns+w;
}
