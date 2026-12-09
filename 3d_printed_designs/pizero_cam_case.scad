// =====================================================================
//  Raspberry Pi Zero W (v1.1) case + detachable tilt/pan camera pod
//  For Pi Camera boards with the standard 25 x 24 mm footprint
//  (Camera Module v1.3 / v2 and most clones; v3 shares the hole layout)
//
//  Parts (render one at a time with  -D 'part="base"'  etc.):
//    base       - tray the Pi screws into            (print floor down)
//    lid        - top, with nut boss for the mount   (print top face down)
//    mount      - camera bracket, bolts to the lid   (print base down)
//    cam_back   - camera cup with hinge tongue       (print standing on its bottom)
//    cam_front  - camera bezel with lens window      (print front face down)
//    assembly   - everything put together (preview only)
//
//  Hardware:
//    4x M2.5 x 8 (or x10) screws  - from underneath, through Pi, into lid posts
//    1x M3 x 12 bolt + M3 nut     - camera tilt hinge (nut is captive)
//    1x M3 x 8  bolt + M3 nut     - mount to lid / pan (nut is captive in lid)
//    Pi Zero camera cable (22-pin to 15-pin), ~10 cm or longer
//
//  Coordinates: Pi board origin = bottom-left corner of the PCB, board
//  bottom face at z = 0. GPIO header along the y = 30 edge, ports along y = 0.
// =====================================================================

/* [Render] */
part = "assembly"; // [assembly, exploded, base, lid, mount, cam_back, cam_front]
tilt = 0;          // preview only: + looks down, - looks up
pan  = 0;          // preview only
show_dummies = true;

/* [Options] */
open_hdmi   = false; // cut-out for mini HDMI
open_usb    = false; // cut-out for the micro-USB data (OTG) port
sd_slot     = true;  // slot so the microSD card can be swapped without opening
gpio_header = false; // set true if a 40-pin header is soldered on
lid_vents   = true;

/* [Fit / tolerances] */
pcb_t      = 1.4;   // Pi Zero PCB thickness; measure yours if you can
clr        = 0.12;  // sliding clearance (camera bezel rim)
m25_pilot  = 2.2;   // self-tapping pilot for M2.5 into plastic
m25_clear  = 2.9;
m25_head_d = 5.4;
m3_clear   = 3.3;
nut_af     = 5.7;   // M3 nut across flats + clearance
nut_h      = 2.6;

$fn = 48;
eps = 0.01;

// ------------------------------------------------------------------
//  Raspberry Pi Zero W
// ------------------------------------------------------------------
pcb_l = 65; pcb_w = 30; pcb_r = 3;
holes = [[3.5,3.5],[61.5,3.5],[3.5,26.5],[61.5,26.5]];
hdmi_x = 12.4; usb_x = 41.4; pwr_x = 54;   // connector centres along y = 0 edge
sd_y  = 16;    // microSD slot centre on the x = 0 edge
csi_y = 15;    // camera connector centre on the x = 65 edge

// ------------------------------------------------------------------
//  Case
// ------------------------------------------------------------------
wall = 1.6; floor_t = 1.6; lid_t = 1.6;
standoff_h = 3.0; standoff_d = 6.4; post_d = 6.0;
gap_l = 0.6;    // SD-card end
gap_r = 1.5;    // camera-connector end (room for the latch)
gap_c = 1.0;    // port side (connectors overhang the PCB slightly)
gap_g = 0.6;    // GPIO side
top_clear = 5.8; // PCB top -> lid underside
case_r = 3;

in_x0 = -gap_l;  in_x1 = pcb_l + gap_r;
in_y0 = -gap_c;  in_y1 = pcb_w + gap_g;
out_x0 = in_x0 - wall; out_x1 = in_x1 + wall;
out_y0 = in_y0 - wall; out_y1 = in_y1 + wall;
z_bot   = -(standoff_h + floor_t);
z_floor = -standoff_h;
z_lid0  = pcb_t + top_clear;   // wall top / lid underside
z_top   = z_lid0 + lid_t;      // lid top

// ------------------------------------------------------------------
//  Camera board (v1.3 / v2 / v3 footprint)
//  cam coords: board front face x = 0 (lens points +x), back x = -1,
//  y centred, z = 0 at the connector (bottom) edge.
// ------------------------------------------------------------------
cam_w = 25; cam_h = 23.862; cam_pcb = 1.0;
cam_holes = [[-10.5, cam_h-14.5], [10.5, cam_h-14.5],
             [-10.5, cam_h-2.0],  [10.5, cam_h-2.0]];     // [y, z]
lens_z  = cam_h - 9.462;
lens_win = 11;        // square lens window; enlarge for bigger lens modules

cw   = 1.6;           // camera housing wall
cg_s = 0.4; cg_b = 1.0; cg_t = 0.4;
c_in_y  = cam_w/2 + cg_s;     c_out_y  = c_in_y + cw;
c_in_z0 = -cg_b;              c_out_z0 = c_in_z0 - cw;
c_in_z1 = cam_h + cg_t;       c_out_z1 = c_in_z1 + cw;
fc = 3.2;  // board front -> bezel inner face (clears the FPC connector)
bc = 2.0;  // board back  -> cup back plate
bp_t = 2.0; fp_t = 1.6;
x_bp0 = -cam_pcb - bc - bp_t;  // cup back, outside
x_bp1 = -cam_pcb - bc;         // cup back, inside
x_fp0 = fc; x_fp1 = fc + fp_t;
rib_cam_w = 18.5;              // ribbon opening in the camera floor
c_r_out = 2.5;

// ------------------------------------------------------------------
//  Hinge / mount
// ------------------------------------------------------------------
hinge_r  = 4.5;
tongue_t = 4.0;
tongue_gap = 0.25;            // per side
finger_t = 3.5;
f_in  = tongue_t/2 + tongue_gap;
f_out = f_in + finger_t;
tx = x_bp0 - 5;               // tongue axis in cam coords
tz = c_out_z0 + hinge_r;      // flat-bottomed tongue sits level with cup floor
H_a = 8.5;                    // hinge axis height above lid top
mb_t = 3;                     // mount base thickness
pan_off = 9.5;                // pan bolt behind hinge axis
axis_x = out_x1 - 1.0;        // hinge axis 1 mm inside the case end
axis_y = pcb_w/2;
pan_x = axis_x - pan_off; pan_y = axis_y;
pan_boss_h = 3.0;             // below lid underside

// ==================================================================
//  helpers
// ==================================================================
module rrect2(x0, y0, x1, y1, r) {
    hull() for (x = [x0+r, x1-r], y = [y0+r, y1-r]) translate([x, y]) circle(r);
}
module rbox(x0, y0, x1, y1, r, h, ch = 0) {   // rounded box, optional bottom chamfer
    if (ch > 0)
        hull() {
            linear_extrude(eps) rrect2(x0+ch, y0+ch, x1-ch, y1-ch, max(r-ch, 0.3));
            translate([0,0,ch]) linear_extrude(h-ch) rrect2(x0, y0, x1, y1, r);
        }
    else linear_extrude(h) rrect2(x0, y0, x1, y1, r);
}
// 2D profile drawn in (x, z), extruded to span y0..y1
module xz_prism(y0, y1) { translate([0, y1, 0]) rotate([90,0,0]) linear_extrude(y1-y0) children(); }
// 2D profile drawn in (y, z), extruded along +x from x0, length L
module yz_prism(x0, L) { translate([x0, 0, 0]) rotate([90,0,90]) linear_extrude(L) children(); }

// ==================================================================
//  BASE
// ==================================================================
module port_cut(x, w, h = 9, r = 2) {
    c = pcb_t + 1.3;   // connector centre height
    xz_prism(out_y0 - 1, in_y0 + 1)
        hull() {
            for (sx = [-1, 1]) translate([x + sx*(w/2 - r), c - h/2 + r]) circle(r);
            translate([x - w/2, z_lid0]) square([w, 2]);
        }
}

module base() {
    difference() {
        union() {
            difference() {
                translate([0,0,z_bot]) rbox(out_x0, out_y0, out_x1, out_y1, case_r, z_lid0 - z_bot, 0.4);
                translate([0,0,z_floor]) rbox(in_x0, in_y0, in_x1, in_y1, case_r - wall, 50);
            }
            for (p = holes) translate([p[0], p[1], z_floor - eps])
                cylinder(d = standoff_d, h = standoff_h + eps);
        }
        // M2.5 screws from underneath: counterbore + clearance
        for (p = holes) translate([p[0], p[1], z_bot - 1]) {
            cylinder(d = m25_head_d, h = 1 + 2.4);
            cylinder(d = m25_clear, h = 20);
        }
        // power port (always) + optional others
        port_cut(pwr_x, 12.5);
        if (open_usb)  port_cut(usb_x, 12.5);
        if (open_hdmi) port_cut(hdmi_x, 14, 10);
        // microSD slot
        if (sd_slot)
            translate([out_x0 - 1, sd_y - 7, pcb_t - 0.8]) cube([wall + 2, 14, 3.8]);
        // camera ribbon slot in the end wall
        translate([in_x1 - 1, csi_y - 7, pcb_t - 0.6]) cube([wall + 2, 14, 3.0]);
    }
}

// ==================================================================
//  LID
// ==================================================================
module lid() {
    difference() {
        union() {
            translate([0,0,z_lid0]) {
                // chamfer goes on the top edge (printed face down)
                translate([0,0,lid_t]) mirror([0,0,1])
                    rbox(out_x0, out_y0, out_x1, out_y1, case_r, lid_t, 0.4);
            }
            for (p = holes) translate([p[0], p[1], pcb_t])
                cylinder(d = post_d, h = z_lid0 - pcb_t + eps);
            translate([pan_x, pan_y, z_lid0 - pan_boss_h])
                cylinder(d = 10, h = pan_boss_h + eps);
        }
        for (p = holes) translate([p[0], p[1], pcb_t - 1])
            cylinder(d = m25_pilot, h = (z_top - 0.6) - (pcb_t - 1));
        // pan bolt + captive nut (from underneath)
        translate([pan_x, pan_y, z_lid0 - pan_boss_h - 1]) {
            cylinder(d = m3_clear, h = 20);
            cylinder(d = nut_af / cos(30), h = 1 + nut_h, $fn = 6);
        }
        if (lid_vents)
            for (x = [15 : 5 : 42]) translate([x, 7.5, z_lid0 - 1])
                hull() { cylinder(d = 2, h = 5, $fn = 16); translate([0, 15, 0]) cylinder(d = 2, h = 5, $fn = 16); }
        if (gpio_header)
            translate([32.5 - 26.5, 26.5 - 3.2, z_lid0 - 1]) cube([53, 6.4, 5]);
    }
}

// ==================================================================
//  CAMERA MOUNT  (frame: hinge axis on the origin, along y)
// ==================================================================
module finger_profile() {
    union() {
        circle(r = hinge_r);
        translate([-hinge_r, -(H_a - mb_t) - eps]) square([hinge_r - 0.5, H_a - mb_t + eps]);
    }
}
module mount() {
    difference() {
        union() {
            translate([0, 0, -H_a]) linear_extrude(mb_t) hull() {
                translate([-pan_off, 0]) circle(r = 5.5);
                translate([-hinge_r, -f_out]) square([hinge_r - 0.5, 2*f_out]);
            }
            xz_prism( f_in,  f_out) finger_profile();
            xz_prism(-f_out, -f_in) finger_profile();
        }
        rotate([90,0,0]) cylinder(d = m3_clear, h = 30, center = true);
        // captive nut on the +y finger, vertex up so it prints without support
        translate([0, f_out - nut_h, 0]) rotate([-90,0,0]) rotate([0,0,30])
            cylinder(d = nut_af / cos(30), h = nut_h + 1, $fn = 6);
        translate([-pan_off, 0, -H_a - 1]) cylinder(d = m3_clear, h = 20);
        // relief between the fingers so the tongue can swing further down
        translate([-3, -f_in, -H_a - 1]) cube([4, 2 * f_in, mb_t + 2]);
    }
}

// ==================================================================
//  CAMERA HOUSING (cam coords)
// ==================================================================
module cam_outline() { rrect2(-c_out_y, c_out_z0, c_out_y, c_out_z1, c_r_out); }
module cam_inline()  { rrect2(-c_in_y,  c_in_z0,  c_in_y,  c_in_z1,  0.8); }

module tongue() {
    xz_prism(-tongue_t/2, tongue_t/2) hull() {
        translate([tx, tz]) circle(r = hinge_r);
        translate([x_bp0 - 1.0, c_out_z0]) square([1.5, 11.5]);
    }
}

detent_x = fc - 0.6;
module cam_back() {
    difference() {
        union() {
            difference() {
                yz_prism(x_bp0, x_fp0 - x_bp0) cam_outline();
                yz_prism(x_bp1, 20) cam_inline();
            }
            for (h = cam_holes) {
                translate([x_bp1 - eps, h[0], h[1]]) rotate([0,90,0]) cylinder(d = 4.4, h = bc);
                translate([-cam_pcb - eps, h[0], h[1]]) rotate([0,90,0])
                    cylinder(d = 1.9, h = cam_pcb + 1.2 + eps, $fn = 24);
            }
            tongue();
        }
        // ribbon opening, open towards the front so the cable drops in
        translate([x_bp1, -rib_cam_w/2, c_out_z0 - 1]) cube([x_fp0 - x_bp1 + 1, rib_cam_w, cw + 2]);
        // hinge hole
        translate([tx, 0, tz]) rotate([90,0,0]) cylinder(d = m3_clear + 0.1, h = 10, center = true);
        // detent grooves for the bezel rim
        for (s = [-1, 1]) translate([detent_x, s * c_in_y, 5]) cylinder(r = 0.55, h = 14, $fn = 16);
    }
}

module cam_front() {
    rim_o_y = c_in_y - clr;  rim_o_z0 = c_in_z0 + clr;  rim_o_z1 = c_in_z1 - clr;
    rim_t = 1.0; rim_d = 1.2;
    difference() {
        union() {
            yz_prism(x_fp0, fp_t) cam_outline();
            for (h = cam_holes) translate([0, h[0], h[1]]) rotate([0,90,0]) cylinder(d = 3.6, h = fc + eps);
            // locating rim (top + sides only; bottom left open for the ribbon)
            difference() {
                yz_prism(fc - rim_d, rim_d + eps) rrect2(-rim_o_y, rim_o_z0, rim_o_y, rim_o_z1, 0.7);
                yz_prism(fc - rim_d - 1, rim_d + 2)
                    rrect2(-rim_o_y + rim_t, rim_o_z0 + rim_t, rim_o_y - rim_t, rim_o_z1 - rim_t, 0.3);
                translate([fc - rim_d - 1, -20, rim_o_z0 - 1]) cube([rim_d + 2, 40, rim_t + 1.2]);
            }
            // detent ridges
            for (s = [-1, 1]) translate([detent_x, s * (rim_o_y - 0.1), 6]) cylinder(r = 0.4, h = 12, $fn = 16);
        }
        // lens window, chamfered outward a little
        hull() {
            yz_prism(x_fp0 - 1, 1 + eps) translate([0, lens_z]) square(lens_win, center = true);
            yz_prism(x_fp1 - eps, 2 * eps) translate([0, lens_z]) offset(r = 0.6) square(lens_win, center = true);
        }
        // peg sockets
        for (h = cam_holes) translate([-eps, h[0], h[1]]) rotate([0,90,0]) cylinder(d = 2.25, h = 1.7, $fn = 24);
    }
}

// ==================================================================
//  Dummies for previews / clearance checks
// ==================================================================
module dummy_pi() {
    color("green") difference() {
        linear_extrude(pcb_t) rrect2(0, 0, pcb_l, pcb_w, pcb_r);
        for (p = holes) translate([p[0], p[1], -1]) cylinder(d = 2.75, h = 5);
    }
    color("silver") {
        translate([hdmi_x - 5.6, -0.5, pcb_t]) cube([11.2, 7.5, 3.4]);
        translate([usb_x - 4, -0.8, pcb_t]) cube([8, 5.8, 2.7]);
        translate([pwr_x - 4, -0.8, pcb_t]) cube([8, 5.8, 2.7]);
    }
    color("black") translate([-2.4, sd_y - 5.5, pcb_t + 0.2]) cube([14, 11, 1.0]);   // microSD
    color("tan")   translate([pcb_l - 3.2, csi_y - 8.5, pcb_t]) cube([3.4, 17, 1.3]);  // CSI
    color("dimgray") translate([24, 10, pcb_t]) cube([12, 12, 1.2]);                // SoC
}
module dummy_cam() {
    color("green") difference() {
        translate([-cam_pcb, -cam_w/2, 0]) cube([cam_pcb, cam_w, cam_h]);
        for (h = cam_holes) translate([-2, h[0], h[1]]) rotate([0,90,0]) cylinder(d = 2.2, h = 4);
    }
    color("black") translate([0, -4.25, lens_z - 4.25]) cube([8, 8.5, 8.5]);          // lens module (v2)
    color("ivory") translate([0, -10, 0.6]) cube([2.4, 20, 5]);                        // FPC connector
}

// ==================================================================
//  Placement
// ==================================================================
module place_mount() {
    translate([pan_x, pan_y, z_top]) rotate([0,0,pan]) translate([pan_off, 0, H_a]) children();
}
module place_cam() { place_mount() rotate([0, tilt, 0]) translate([-tx, 0, -tz]) children(); }

module assembly(explode = 0) {
    color("#3a3f47") translate([0,0,-explode]) base();
    color("#4a505a") translate([0,0,explode]) lid();
    if (show_dummies) dummy_pi();
    translate([0,0,2*explode]) {
        color("#e07a1f") place_mount() mount();
        translate([explode, 0, explode * 0.6]) place_cam() {
            color("#f2f2f2") translate([-explode * 0.6, 0, 0]) cam_back();
            color("#e07a1f") translate([explode * 0.6, 0, 0]) cam_front();
            if (show_dummies) dummy_cam();
        }
    }
}

// ==================================================================
//  Print orientations
// ==================================================================
if (part == "assembly") assembly();
else if (part == "exploded") assembly(12);
else if (part == "base") translate([0,0,-z_bot]) base();
else if (part == "lid") translate([0,0,z_top]) rotate([180,0,0]) lid();
else if (part == "mount") translate([0,0,H_a]) mount();
else if (part == "cam_back") translate([0,0,-c_out_z0]) cam_back();
else if (part == "cam_front") translate([0,0,x_fp1]) rotate([0,90,0]) cam_front();
