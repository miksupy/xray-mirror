# Lift mode

`lift.html` shows the spine, pelvis, legs and working muscles over a side-on view of someone lifting, live from a webcam or from a video file. It warns when the lower back comes near the end of its range.

## Use

1. Serve the repository folder, for example `python3 -m http.server 8000`, and open `http://localhost:8000/lift.html`. Browsers only allow the camera on `localhost` or HTTPS.
2. Put the camera at hip height, side-on, whole body in view. A close-fitting top matters: the lower back is read from the outline.
3. Press **Stand tall** (arms crossed on the chest), then **Full bend**. Without these it uses average values.
4. Enter your height, body weight and the weight you lift.

## How it works

| Step | Method |
|---|---|
| Joints and outline | MediaPipe pose tracker with its person mask |
| Lower back bend | An arc is fitted to the outline of the back between the glutes and mid back. Its bend is converted to L1-S1 flexion with a table made by bending the anatomical model's own skin by known angles |
| Pelvis tilt | The tilt that makes the bent spine join the tracked hip and shoulder |
| Loads | Static forces from body segments and the bar about L5/S1, hip, knee and ankle |
| Muscle effort | Joint moments shared between muscles by size and lever arm, smallest sum of squared activations |

Zones are fractions of the person's range: rounding from 45%, near the limit from 75%, strongly arched from 75% of the backward range. These cut-offs, the training-level multipliers and the back's peak strength are choices made here, not published limits.

## Accuracy

- On the model's own silhouette the bend is recovered within 5 degrees (`test/`). That uses the same body that made the table, so expect more error on real people.
- On real public-domain lifting footage the overlay and angles were checked by eye only. There was no X-ray or motion-capture reference.
- It refuses to judge the back when the view is turned, or an arm or bar hides the outline. Arms hanging straight down while standing hide it.
- Muscle effort and disc load are calculated, not measured. They ignore speed, bracing and passive tissue.
- Rounding has not been shown to cause back pain by itself: a [review](https://doi.org/10.2519/jospt.2020.9218) found low-quality evidence of no difference. [National-class powerlifters](https://doi.org/10.1016/0021-9290%2892%2990242-S) deadlifted with their lumbar joints 1.5 to 13 degrees short of full flexion.

## Sources

- Peak lumbar flexion (60 degrees): [Tafazzol 2014](https://doi.org/10.1016/j.clinbiomech.2013.10.021)
- Share of motion per lumbar level: [Dvorak 1991](https://doi.org/10.1097/00007632-199105000-00014)
- Segment masses: [de Leva 1996](https://doi.org/10.1016/0021-9290%2895%2900178-6)
- Muscle sizes and knee lever arms: [Arnold 2010](https://doi.org/10.1007/s10439-009-9852-5)
- Hip lever arms: [Németh and Ohlsén 1985](https://doi.org/10.1016/0021-9290%2885%2990005-3)
- Back muscle lever arm: [McGill and Norman 1987](https://doi.org/10.1016/0021-9290%2887%2990280-6)
- Disc pressure comparison: [Wilke 1999](https://doi.org/10.1097/00007632-199904150-00005)

Apart from Arnold 2010, these were read as abstracts or tables only. The segment mass figures were entered from general knowledge of the paper's table and should be checked against it.

Footage used for checking (public domain, U.S. Marine Corps via DVIDS): [deadlift](https://www.dvidshub.net/video/548431), [Romanian deadlift](https://www.dvidshub.net/video/548437), [front squat](https://www.dvidshub.net/video/548433), [back squat](https://www.dvidshub.net/video/548426). The appearance of U.S. Department of Defense visual information does not imply or constitute DoD endorsement.

## Change it

Edit `src/`, then:

```
node --test lift/test/*.test.mjs
node lift/tools/build_page.mjs     # writes lift.html
```

`tools/build_anatomy.py` rebuilds the 3D pack from BodyParts3D OBJ files.

Anatomy models (`src/anatomy.*`, `test/skin_fixture.json` and their copy in `lift.html`): BodyParts3D, © The Database Center for Life Science, CC Attribution-Share Alike 2.1 Japan. Simplified, re-aligned and given joints.
