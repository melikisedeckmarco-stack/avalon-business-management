#!/usr/bin/env python3
"""
Generate PWA compliant PNG icons and favicon for AVALON INVESTMENT.
Uses pure Python standard library (zlib + struct) to output 100% compliant PNG images.
"""
import os
import math
import struct
import zlib

def create_png(width, height, get_pixel):
    """Generates valid PNG binary bytes from a pixel function (x, y) -> (r, g, b, a)."""
    # Header
    png_signature = b'\x89PNG\r\n\x1a\n'
    
    # IHDR Chunk
    ihdr_data = struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0)
    ihdr_crc = zlib.crc32(b'IHDR' + ihdr_data)
    ihdr_chunk = struct.pack('>I', len(ihdr_data)) + b'IHDR' + ihdr_data + struct.pack('>I', ihdr_crc)
    
    # IDAT Chunk (Scanlines with filter byte 0)
    raw_scanlines = bytearray()
    for y in range(height):
        raw_scanlines.append(0)  # Filter type 0: None
        for x in range(width):
            r, g, b, a = get_pixel(x, y)
            raw_scanlines.extend((int(r) & 0xFF, int(g) & 0xFF, int(b) & 0xFF, int(a) & 0xFF))
            
    compressed = zlib.compress(bytes(raw_scanlines), 9)
    idat_crc = zlib.crc32(b'IDAT' + compressed)
    idat_chunk = struct.pack('>I', len(compressed)) + b'IDAT' + compressed + struct.pack('>I', idat_crc)
    
    # IEND Chunk
    iend_crc = zlib.crc32(b'IEND')
    iend_chunk = struct.pack('>I', 0) + b'IEND' + struct.pack('>I', iend_crc)
    
    return png_signature + ihdr_chunk + idat_chunk + iend_chunk


def render_avalon_icon(size, is_maskable=False):
    # Palette
    ROYAL_DARK = (7, 25, 66, 255)       # #071942
    ROYAL_DEEP = (3, 11, 32, 255)       # #030b20
    ROYAL_ACCENT = (14, 43, 110, 255)   # #0e2b6e
    GOLD_LIGHT = (254, 240, 138, 255)   # #fef08a
    GOLD_MAIN = (250, 204, 21, 255)     # #facc15
    GOLD_DARK = (202, 138, 4, 255)      # #ca8a04
    WHITE = (255, 255, 255, 255)
    TRANSPARENT = (0, 0, 0, 0)

    # Scale factor and offset
    scale = 0.72 if is_maskable else 0.88
    center = size / 2.0
    corner_radius = 0.0 if is_maskable else (size * 0.22)

    def point_in_triangle(px, py, x1, y1, x2, y2, x3, y3):
        d1 = (px - x2) * (y1 - y2) - (x1 - x2) * (py - y2)
        d2 = (px - x3) * (y2 - y3) - (x2 - x3) * (py - y3)
        d3 = (px - x1) * (y3 - y1) - (x3 - x1) * (py - y1)
        has_neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
        has_pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
        return not (has_neg and has_pos)

    def get_pixel(x, y):
        # 1. Background bounds
        if not is_maskable:
            # Rounded rectangle distance check
            dx = max(abs(x - center) - (center - corner_radius), 0)
            dy = max(abs(y - center) - (center - corner_radius), 0)
            if math.hypot(dx, dy) > corner_radius:
                return TRANSPARENT
        
        # Radial background gradient from top-left to bottom-right
        grad_t = (x + y) / (2.0 * size)
        bg_r = int(ROYAL_ACCENT[0] * (1 - grad_t) + ROYAL_DEEP[0] * grad_t)
        bg_g = int(ROYAL_ACCENT[1] * (1 - grad_t) + ROYAL_DEEP[1] * grad_t)
        bg_b = int(ROYAL_ACCENT[2] * (1 - grad_t) + ROYAL_DEEP[2] * grad_t)
        current_color = (bg_r, bg_g, bg_b, 255)

        # Normalize coordinates relative to center, scaled to 512 base
        nx = (x - center) / scale
        ny = (y - center) / scale
        # Base 512 range: -256 to +256
        bx = nx
        by = ny

        # 2. Outer Shield Outline
        # Shield curve: y from -170 to +180
        # Width at y: top cap from -170 to -110, then straight/curved down to +180
        if -180 <= by <= 180:
            if by < -110:
                top_pct = (by + 180) / 70.0
                shield_w = 60 + 100 * math.sqrt(max(0.0, top_pct))
            elif by < 40:
                shield_w = 160
            else:
                pct = (by - 40) / 140.0
                shield_w = 160 * (1.0 - (pct ** 1.5))
            
            # Distance from shield boundary
            dist_from_border = abs(abs(bx) - shield_w)
            if abs(bx) <= shield_w:
                if dist_from_border <= 8:
                    # Gold border of shield
                    return GOLD_MAIN
                elif dist_from_border <= 12:
                    return GOLD_DARK
                else:
                    # Shield inner backdrop
                    current_color = (15, 30, 80, 255)

        # 3. Geometric Avalon "A" Monogram & Chevron
        # A legs: Apex at (0, -100) down to left (-75, +85) and right (+75, +85)
        # Outer triangle: (0, -100), (-85, +85), (+85, +85)
        in_outer_a = point_in_triangle(bx, by, 0, -100, -80, 85, 80, 85)
        # Inner triangle cutout: (0, -40), (-40, 50), (+40, 50)
        in_inner_cutout = point_in_triangle(bx, by, 0, -45, -35, 45, 35, 45)
        # Under bar cutout
        in_crossbar_gap = (by > 50) and (abs(bx) < (by - 50) * 0.7 + 10)

        if in_outer_a and not in_inner_cutout and not in_crossbar_gap:
            # Gold body of A
            return GOLD_MAIN

        # Upward Chevron Crest in white
        # Crest apex (0, -75), wings (-35, -20) to (35, -20)
        in_chevron_outer = point_in_triangle(bx, by, 0, -85, -38, -15, 38, -15)
        in_chevron_inner = point_in_triangle(bx, by, 0, -55, -24, -15, 24, -15)
        if in_chevron_outer and not in_chevron_inner:
            return WHITE

        # Crossbar Diamond at (0, 30)
        if abs(bx) + abs(by - 30) <= 12:
            return WHITE

        # Base gold pillar
        if 98 <= by <= 108 and abs(bx) <= 80:
            return GOLD_LIGHT if 98 <= by <= 101 else GOLD_MAIN

        # Bottom gold accent dot
        if math.hypot(bx, by - 128) <= 6:
            return GOLD_MAIN

        return current_color

    return create_png(size, size, get_pixel)


def main():
    os.makedirs('public', exist_ok=True)
    
    print('Generating public/pwa-192x192.png...')
    with open('public/pwa-192x192.png', 'wb') as f:
        f.write(render_avalon_icon(192, is_maskable=False))
        
    print('Generating public/pwa-512x512.png...')
    with open('public/pwa-512x512.png', 'wb') as f:
        f.write(render_avalon_icon(512, is_maskable=False))
        
    print('Generating public/pwa-maskable-512x512.png...')
    with open('public/pwa-maskable-512x512.png', 'wb') as f:
        f.write(render_avalon_icon(512, is_maskable=True))
        
    print('Generating public/apple-touch-icon.png (180x180)...')
    with open('public/apple-touch-icon.png', 'wb') as f:
        f.write(render_avalon_icon(180, is_maskable=False))

    # Favicon 64x64 PNG
    print('Generating public/favicon.ico...')
    with open('public/favicon.ico', 'wb') as f:
        f.write(render_avalon_icon(64, is_maskable=False))
        
    print('All PWA icons generated successfully.')

if __name__ == '__main__':
    main()
