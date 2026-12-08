from PIL import Image
import numpy as np, glob

fs = sorted(glob.glob('corridor-sketch/frames/*.png'))
prev = None
starts = []
for i, f in enumerate(fs):
    a = np.asarray(Image.open(f).convert('L'), dtype=np.int16)
    if prev is None or np.abs(a - prev).max() > 2:
        starts.append(i)
    prev = a
print('drawings', len(starts))
print('first', starts[:12])
print('diffs sample', starts[1:13])
