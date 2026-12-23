import {
  ASPECT_SIZES,
  ASPECTS,
  bindingVocabulary,
  elementVocabulary,
  PLATFORM_EASINGS,
  SAFE_AREAS,
  type TimelineInput,
} from "clavid-engine";

const sizes = ASPECTS.map((a) => `${a} ${ASPECT_SIZES[a].width}x${ASPECT_SIZES[a].height}`).join(
  ", ",
);

export const INSTRUCTIONS = `These tools make videos on this computer from titles, shapes, pictures, clips, sound and captions. Read video_guide before the first edit.

Make what is missing instead of asking for a file: titles, shapes, icons, backgrounds, counters and captions are all built with edits. Only pictures, video and sound need a file, placed in the media folder that list_media names.`;

const GUIDE = `Build a video:
1. Save a canvas with save_video: size, fps, length, background and one or more tracks.
2. Add clips with edit_video. A composition clip ({ "kind": "composition", "id", "start", "duration", "elements": [] }) holds elements: add_element, update_element, move_element, group_elements.
3. Animate with keyframes on an element: { "<setting>": [{ "frame", "value", "easing" }] }, frames counted from the element's start.
4. Captions are a subtitle clip with the words inline: "cues": [{ "start", "end", "text" }], times in seconds from the clip's start.
5. Look at it: render_frame before, during and after each animation. Fix what is wrong and look again.
6. Export with start_render, then read get_render until status is done.

Rules:
- Times are frames: a clip shows on [start, start + duration); at 30 fps, 90 frames are 3 seconds.
- Positions and sizes are pixels inside the clip's box, which is the whole frame unless box is set. Common sizes: ${sizes}.
- Colours look like "#1D4ED8". A setting can use a theme colour instead: { "token": "accent" }.
- Media: put the file in the media folder, then set_asset with its src from list_media. The samples listed there work too.
- safeArea keeps text clear of an app's buttons: ${SAFE_AREAS.join(", ")}.
- To change a saved video, read summarize_video and pass its revision as expectRevision. The person may have edited the file too.
- Mistakes come back with the path of the field to fix.`;

export const EXAMPLE_VIDEO: TimelineInput = {
  version: 1,
  width: 1920,
  height: 1080,
  fps: 30,
  durationInFrames: 90,
  background: "#07090D",
  theme: { accent: "#F5A524" },
  tracks: [
    {
      id: "titles",
      clips: [
        {
          id: "opening",
          kind: "composition",
          label: "Opening title",
          start: 0,
          duration: 90,
          elements: [
            {
              id: "bar",
              primitive: "shape",
              geometry: "box",
              name: "Accent bar",
              props: { x: 160, y: 470, width: 12, height: 140, fill: { token: "accent" } },
            },
            {
              id: "title",
              primitive: "text",
              name: "Big title",
              props: { x: 200, y: 480, width: 1400, text: "Hello", fontSize: 96 },
              keyframes: {
                opacity: [
                  { frame: 0, value: 0, easing: "easeOutCubic" },
                  { frame: 18, value: 1 },
                ],
              },
            },
          ],
        },
      ],
    },
  ],
};

export const fullGuide = () =>
  [
    GUIDE,
    elementVocabulary(),
    bindingVocabulary(),
    `Named easings: ${Object.keys(PLATFORM_EASINGS).join(", ")}.`,
    `Example:\n${JSON.stringify(EXAMPLE_VIDEO)}`,
  ].join("\n\n");
