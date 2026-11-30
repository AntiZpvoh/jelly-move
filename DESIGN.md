# Design System Inspired by Lovable

Source: getdesign.md catalog slug `lovable` (https://getdesign.md/lovable/design-md). Applied to the therapist activity screens. Camera Plain Variable is not bundled; the UI falls back to `ui-sans-serif, system-ui` and a Chinese system face.

## Color

- Cream `#f7f4ed`: page and card background. Not pure white.
- Charcoal `#1c1c1c`: text, headings, primary buttons.
- Off-white `#fcfbf8`: text on dark buttons.
- Muted `#5f5f5d`: secondary copy.
- Border `#eceae4`: cards, dividers, inputs.
- Interactive border `rgba(28, 28, 28, 0.4)`.
- Hover tint `rgba(28, 28, 28, 0.04)`.

## Type

One humanist sans. Headings weight 600. Body, buttons, and labels weight 400. Page title 36px, letter-spacing -0.9px. Step titles 20px. Body 16px. Captions 14px.

## Components

- Primary button: charcoal, off-white text, 6px radius, inset highlight. Not a pill.
- Secondary button: transparent, charcoal text, 1px interactive border.
- Cards: cream, 1px `#eceae4` border, 12px radius, no drop shadow.
- Inputs and selects: cream, `#eceae4` border, 6px radius, 44px tall.
- Selected note: charcoal fill. Unselected note: outline.
- Focus: soft shadow plus a blue ring.

## Don't

- Don't use pure white as the page background.
- Don't use heavy card shadows.
- Don't add a saturated accent color.
- Don't use pill radius on rectangular buttons.
- Don't use a serif for labels or buttons.
