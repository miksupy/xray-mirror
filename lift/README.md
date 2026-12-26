# Lift mode

`lift.html` shows the spine, pelvis, legs and working muscles over a side-on view of someone lifting, live from a webcam or from a video file. It warns when the lower back comes near the end of its range.

## Use

1. Serve the repository folder, for example `python3 -m http.server 8000`, and open `http://localhost:8000/lift.html`. Browsers only allow the camera on `localhost` or HTTPS.
2. Put the camera at hip height, side-on, whole body in view. A close-fitting top matters: the lower back is read from the outline.
   Keep the space behind you empty: a person right behind your back gets merged into the outline.
3. Press **Good reps** and do three light repetitions with the back position you want to keep. The warning then compares you with those. **Stand tall** and **Full bend** are the other option: they set your own upright shape and end of range. Do them before Good reps, because they clear it.
4. Enter your height, body weight and the weight you lift.

## How it works

| Step | Method |
|---|---|
| Joints and outline | MediaPipe pose tracker with its person mask |
| Lower back bend | An arc is fitted to the outline of the back between the glutes and mid back. Its bend is converted to L1-S1 flexion with a table made by bending the anatomical model's own skin by known angles |
| Pelvis tilt | The tilt that makes the bent spine join the tracked hip and shoulder |
| Loads | Static forces from body segments and the bar about L5/S1, hip, knee and ankle |
| Muscle effort | Joint moments shared between muscles by size and lever arm, smallest sum of squared activations |

| Set-up used | Amber from | Red from (held for 0.35 s) |
|---|---|---|
| Good reps | 5 degrees rounder than those reps | 10 degrees rounder |
| Stand tall or Full bend | 45% of the range | 75% of the range |
| None | 45% of the range (27 degrees) | 52 degrees |

"Strongly arched" starts at 75% of the backward range. These cut-offs, the training-level multipliers and the back's peak strength are choices made here, not published limits.

## Accuracy

- On the model's own silhouette the bend is recovered within 5 degrees (`test/`). That uses the same body that made the table, so expect more error on real people.
- Against labels: 191 deadlift clips of 7 lifters from [MyDeadlift](https://doi.org/10.17632/w5prmmxyt9.1) (CC BY 4.0), 54 of them labelled "rounded back".

  | | Red warning on rounded clips | Red warning on the other clips |
  |---|---|---|
  | First version, no set-up | 39 of 54 (72%) | 46 of 137 (34%) |
  | Now, no set-up | 59% | 12% |
  | Now, three good reps saved | 75% | 15% (of 126; one lifter has no rounded clips) |
  | The same without lifter 6 | 90% | 7% |

  Lifter 6 fails: someone sits right behind them and is merged into the outline, which gives false warnings, and their rounded clips read hardly rounder than their good ones. The cut-offs were chosen on these same clips, so expect somewhat worse on new people. The label is a judgement of the whole back by eye, not a measured lower-back angle. All clips are deadlifts; squats were not scored. Stand tall and Full bend could not be scored, because no clip shows them. `tools/score_deadlifts.mjs` repeats the scoring from stored pose tracker output.
- Shirts matter: without a set-up, good lifts read as 20 to 50 degrees because loose cloth fills the hollow of the back. Read the angle as a comparison with yourself, not as a true spine angle.
- On other public-domain lifting footage the overlay and angles were checked by eye only. There was no X-ray or motion-capture reference.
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
