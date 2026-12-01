import os, random
from PIL import Image
r = random.Random(1)
def noise(w, h):
    return Image.frombytes('RGB', (w, h), r.randbytes(w * h * 3))
noise(3400, 3400).save('/out/noisy.jpg', 'JPEG', quality=45)
pages = [noise(1800, 2400) for _ in range(3)]
pages[0].save('/out/noisy.pdf', 'PDF', resolution=150.0, save_all=True, append_images=pages[1:])
for n in ('noisy.jpg', 'noisy.pdf'):
    print(n, os.path.getsize('/out/' + n))
