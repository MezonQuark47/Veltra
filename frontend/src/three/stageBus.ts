// How far down the landing the reader is (0..1), for the 3D scene. The landing
// writes it on scroll and the scene reads it every frame. Kept free of three.js so the landing does
// not pull the 3D bundle in.

export const landingStage = { value: 0, active: false }
