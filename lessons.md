# Lecciones

Una entrada por fallo corregido, para no repetirlo. Léelas antes de tocar la parte que nombran.

Cada entrada dice qué se vio (`Symptom`), por qué pasó (`Root cause`), qué lo evita (`Rule`) y qué prueba lo vigila (`Enforced by`). Sin una prueba o regla que la vigile, no se añade.

Empiezan en L36 porque se escribieron primero en otro repositorio; se conserva el número porque los issues ya lo citan. La siguiente es el número que sigue a la última. Nunca incluyas claves ni datos personales.

## L36 — An ignore rule for generated files also hid source data (#5)
- Symptom: the catalog tests passed locally and failed in CI with `ENOENT` on four JSON files that were never committed.
- Root cause: `.gitignore` listed `data` with no leading slash, meant for the runtime folder. Git matched every folder with that name, including the catalog's source data, and nothing warned about it.
- Rule: anchor ignore rules for generated folders with a leading slash, and read `git status --ignored` when adding a folder of data files.
- Enforced by: `studio/tests/t05-catalogo.test.ts`, which reads the real data files and runs in this repo's CI

## L37 — A retry due between two clock reads was never run (#4)
- Symptom: found in review: under load, about 4 in 1,000 retries stayed pending after they were due, until something else woke the queue.
- Root cause: the scheduler read the clock once for "what can run now" and again for "when is the next one". A retry due between the two reads was in neither answer, so no timer was set.
- Rule: read the clock once per scheduling pass and use that value in every query of the pass. Test it with a clock that advances on each read.
- Enforced by: `studio/tests/t04-cola.test.ts`

## L38 — A slow webhook reply made the same job run twice (#7)
- Symptom: found in review: when the bot took over 10 seconds to answer the webhook, or the server stopped while sending, the job was sent again and the first result was ignored.
- Root cause: the external id was saved only after the reply, and a reply timeout was treated as "not received".
- Rule: once a request that starts costly work may have reached the other side, treat a missing reply as accepted, keep its id and look for the result. Resend only when the connection was never made or the reply was an error.
- Enforced by: `studio/tests/t07-grokbot.test.ts`

## L39 — A generated voice that did not say the script was accepted (#10)
- Symptom: found in review: an audio with an added introduction, or a refusal read aloud in place of a scene, was marked as finished.
- Root cause: when the returned words contradicted the script, the code dropped only the timings and filled them in from the script, so the mismatch was hidden.
- Rule: when generated output carries evidence that it is wrong, reject the output. Never replace the evidence with the expected value.
- Enforced by: `studio/tests/t10-audio.test.ts`

## L40 — The model's own proposal counted as a source of facts (#11)
- Symptom: found in review: an invented claim ("Baja 17 kilos") in a proposed angle reached the script with no warning.
- Root cause: the check for invented figures compared the script with every input, and one of the inputs was text the model itself had written earlier.
- Rule: a check for invented facts trusts only what the person typed. Earlier model output is never evidence.
- Enforced by: `studio/tests/t11-guion.test.ts`

## L41 — A storage failure threw away a finished generation (#12)
- Symptom: found in review: one failed read from storage discarded a good clip and paid for another.
- Root cause: any error while checking a delivered file was treated as "the file is bad", which forgets its id.
- Rule: give "the output is invalid" its own error type. Only that type discards finished work; every other error resumes it.
- Enforced by: `studio/tests/t12-escenas.test.ts`

## L42 — The final video lost its sound after the first scene (#13)
- Symptom: found in review: some videos with music kept the picture to the end, but the audio stopped after about 4 of 32 seconds. The tests passed.
- Root cause: ffmpeg's `amix` can emit frames with no timestamp when its first input ends, and the next filter then cut the audio. The tests measured the file's length, not the length of the audio.
- Rule: check each stream of a finished media file, not only the file, and refuse to deliver it when they differ. Reset timestamps after mixing.
- Enforced by: `studio/tests/t13-montaje.test.ts`

## L43 — A lost reply made the person order and pay twice (#15)
- Symptom: found in review: when the reply to "Crear" was lost, or the page reloaded meanwhile, the app said the order had failed. Trying again produced everything twice.
- Root cause: the order had no identity of its own, so the server could not tell a retry from a new order.
- Rule: a request that starts costly work carries an id created by the client and kept until the answer arrives. The server returns the existing result for an id it already knows.
- Enforced by: `studio/tests/t15-v1.test.ts`

## L44 — The model's score and its decision contradicted each other (#14)
- Symptom: found in review: an image scored 1 with the decision "approve" went on to be animated, and one scored 9.5 with "repeat" was generated again three times.
- Root cause: the answer had two fields for the same judgement, and the code trusted the decision without comparing it with the score.
- Rule: ask a model for the evidence only, and derive the decision in code from one rule.
- Enforced by: `studio/tests/t14-revisor.test.ts`

## L45 — A failed check let everything through (#18)
- Symptom: when scoring the proposed people failed, they were still offered, although that step was also the only check that they were adults.
- Root cause: the step was treated as optional ranking, so its failure only added a notice. Its second purpose was written down nowhere.
- Rule: when a step is also a required check, its failure blocks the result. Say so in its name or in a test.
- Enforced by: `studio/tests/t18-avatar.test.ts`

## L46 — Denying a claim made the app treat it as true (#17)
- Symptom: found in review: after the person wrote "the cup is not unbreakable", a script saying "your cup is unbreakable" was approved with no warning.
- Root cause: every word the person typed was added to the known facts, without looking at whether it was affirmed or denied.
- Rule: user text is not evidence of a fact by itself. Keep confirmed and denied claims apart, and test both.
- Enforced by: `studio/tests/t17-proyectos.test.ts`

## L47 — Any "unsupported" answer turned a feature off for a day (#21)
- Symptom: found in review: the engine answered that it could not make a song of exactly 22 seconds, and every musical order was then blocked for 24 hours.
- Root cause: one error prefix covers both "I cannot do this at all" and "I cannot do this exact request", and the code always read it as the first.
- Rule: disable a feature for everyone only on evidence that the ability itself is missing. When the reason is unclear, fail that one request.
- Enforced by: `studio/tests/t21-musical.test.ts`

## L48 — The copy check rejected ordinary sales phrases (#20)
- Symptom: found in review: 12 of 20 everyday phrases shared by two ads, such as "last units available", were treated as copied, and the video failed after spending its runs.
- Root cause: the check was tested only with copied sentences, never with normal text that two ads share by chance.
- Rule: test a detector that can block work with both lists, what it must catch and what it must let through. Block only on clear cases and warn on the rest.
- Enforced by: `studio/tests/t20-clonar.test.ts`

## L49 — The cost shown on screen was lower than the real one (#19)
- Symptom: found in review: the edit form announced 1 or 2 engine runs, but an earlier unfinished change was applied too and 5 were spent.
- Root cause: the screen estimated the cost with its own rules, separate from the server code that decides what to run.
- Rule: compute a cost estimate with the same code that does the work, for example a dry run that is rolled back, and test it against what was really requested.
- Enforced by: `studio/tests/t19-videos.test.ts`

## L50 — A paid result was bought again when its download failed (#8)
- Symptom: found in review: when the finished file could not be downloaded or did not validate, the job retried from the start and paid for up to three generations.
- Root cause: every failure was treated as retryable, without separating "the provider never made it" from "it was made and paid, but we could not use it".
- Rule: once a paid provider reports success, retry only the read, and end with the provider's request id if it still fails. Test it by counting the create requests.
- Enforced by: `studio/tests/t08-fal.test.ts`, `studio/tests/t09-replicate.test.ts`

## L51 — The same person got another face in the next script (#22)
- Symptom: found in review: with several scripts in one project, a speaker could appear with the face and voice of another person.
- Root cause: speaker letters were assigned per script, in order of appearance, while faces and voices were stored per letter for the whole project.
- Rule: assign an identity key at the same scope where its data is stored, and test it with two scripts whose people appear in a different order.
- Enforced by: `studio/tests/t22-produccion.test.ts`

## L52 — A screen recording that ended on a still image hung the render (#23)
- Symptom: found in review: FFmpeg used all the CPU for minutes and never finished, holding one of the two job slots.
- Root cause: phones write no frames while the screen is still, so a trimmed part had no frames and the filter that holds the last frame waited forever for one.
- Rule: convert user recordings to a constant frame rate, holding the last frame, before trimming them, and give every FFmpeg call a time limit. Test with a video track shorter than its file.
- Enforced by: `studio/tests/t23-graficos.test.ts`

## L53 — The same input gave two results depending on when it was sent (#22)
- Symptom: found in review: one reference video produced a 20 s or a 29 s script, depending on whether the project was created before or after its analysis finished.
- Root cause: a value derived from slow background work was fixed at creation, with a default when that work was not ready.
- Rule: derive such a value at the step that needs it, once its source is ready, and store whether the person chose it. Test both orders.
- Enforced by: `studio/tests/t22b-trend.test.ts`

## L54 — Capital letters lost their accents in one caption style (#24)
- Symptom: found in review: the "Bloques" style drew "MAÑANA" and "PINGÜINO" without the tilde and the dots.
- Root cause: the box that reveals the text was sized for plain capitals, and accents on capitals rise above that height.
- Rule: size text boxes and clips for accented capitals (Ñ, Ü, Ó), and test by comparing the pixels of the accented and plain word.
- Enforced by: `studio/tests/t24-estilos.test.ts`

## L55 — A paid engine was completed by the mock one (#26)
- Symptom: found in review: with the example settings, a paid engine charged for images and clips while the text and voice came from the simulated engine.
- Root cause: the fallback for missing capabilities used the default engine without checking that the default was only for tests.
- Rule: a test double never fills in for a real service: fail before spending and name what is missing. Test the fallback with the example settings.
- Enforced by: `studio/tests/t26-motor-costo.test.ts`

## L56 — An unsaved draft blocked a project forever (#25)
- Symptom: found in review: after another tab regenerated a step, a draft kept in the browser for an item that no longer existed disabled the approve button, even after a reload.
- Root cause: any stored draft counted as pending work, without checking that its item was still on the page.
- Rule: match stored drafts against the current items on every load, and drop orphans with a notice. Test with two tabs.
- Enforced by: `studio/e2e/t25-paso-a-paso.spec.ts`

## L57 — A test failed only on a slow machine because its fake really cancelled (#26)
- Symptom: CI on `main` failed with 8 paid images instead of 4, although the change only touched documents.
- Root cause: the test pretended that an order was still running, but the simulated engine underneath obeyed the cancellation. On a slow machine the image was not finished yet, so it was really cut and asking for another was correct.
- Rule: a fake that claims a state must hold it in every call, including cancel. Repeat tests that depend on time with a slowed-down FFmpeg.
- Enforced by: `studio/tests/t26-motor-costo.test.ts`

## L58 — Narrated videos could never finish with the real bot (#2)
- Symptom: found before the first real video: the studio asked for the whole narration in one audio file, but the real routine takes voice from a clip of 15 seconds at most. It would be rejected three times and the video would fail after paying for images. Songs had the same limit.
- Root cause: the fake bot could speak for any length, so every test passed, and the fallback to one voice per scene only started after a complete audio file arrived.
- Rule: when the real service shows a limit, put it in the engine and in its fake on the same day, and check it before spending.
- Enforced by: `studio/tests/t10-audio.test.ts`, `studio/tests/t21-musical.test.ts`

## L59 — The first real video hung on its script because the message was cut (#27)
- Symptom: Grok Bot accepted the script job (HTTP 200), then delivered neither a result nor an error for 20 minutes. Short jobs worked.
- Root cause: the bot sees about 4000 characters of a webhook message. The upload and error URLs came after a 6000-character prompt, so it had nowhere to answer. The limit is not documented, and the fake bot read messages of any length.
- Rule: put the delivery fields first and send long content as a file. When a real service goes silent, probe it with a trivial job of the same size before touching the content.
- Enforced by: `studio/tests/t07-grokbot.test.ts`, `MAX_VISIBLE_CHARS` in `scripts/fake-studio-bot.mjs`

## L60 — One silent job froze a whole video for an hour (#27)
- Symptom: in the first real video, 4 of 19 accepted Grok Bot jobs never delivered a result or an error. One was a voice, so the video failed after 62 minutes with every image ready.
- Root cause: a silent job was waited for 20 minutes, then resumed for another 20 before asking again. That protects paid engines, but Grok Bot answers in under 3 minutes or never.
- Rule: set each engine's patience from measured times, and treat silence as a lost job: ask again at once, a limited number of times.
- Enforced by: `studio/tests/engines.test.ts`, `studio/tests/t07-grokbot.test.ts`

## L61 — A 60 ms margin made a test fail only on a busy machine (#62)
- Symptom: a Grok Bot test failed when the whole suite ran in parallel with the browser tests, and passed alone.
- Root cause: the test gave a job 60 ms before it counted as lost, and expected the first check to happen earlier. A busy machine took longer.
- Rule: a test that waits for a deadline needs at least one second between "not yet" and "already", or a fake clock.
- Enforced by: `studio/tests/t07-grokbot.test.ts`

## L62 — Runware rejected every script request (#62)
- Symptom: the first real text request failed with `Missing required parameter: 'jsonSchema'`. All tests passed.
- Root cause: with `outputFormat: "JSON"` the service requires `jsonSchema`, but its published schema does not say so, and the fake checked requests only against that schema. Sent bare, the schema also turns on strict mode, which returned broken JSON for ours.
- Rule: a published schema is not proof that a request is valid. Before calling an engine ready, send one real cheap request of each type, and make the fake reject what the service rejects.
- Enforced by: `studio/tests/runware-falso.ts`, `studio/tests/t28-runware.test.ts`

## L63 — No narrated video could be created with Runware (#62)
- Symptom: estimating a video failed with "no tiene una voz para «-»". Creating one runs the same estimate, so it would fail too.
- Root cause: the estimate asked for the price of a voice named "-". The older engines ignored the name; the new one checks it. The engine was tested with single requests, never by estimating a whole video.
- Rule: a placeholder in an estimate must be a valid value. Test a new engine by pricing one video of each theme.
- Enforced by: `studio/tests/t28-modelos.test.ts`

## L64 — Each scene of the narrator sounded like a different person (#62)
- Symptom: the first SUMAQ video had one voice per scene, with a median pitch from 125 to 200 Hz, and one scene added a word of its own.
- Root cause: the narration is recorded in one take and cut at its pauses. The cutter gave up on good takes when a pause was split by a click or two pauses were close, and fell back to recording scene by scene.
- Rule: text to speech changes from one request to the next even with the same voice, so one narration is one request. Test the cutter with pauses measured in real takes.
- Enforced by: `studio/tests/t10-audio.test.ts`

## L65 — The product stood in the scenes about not having it (#62)
- Symptom: in the quick video and in the on-camera one, the thermos appeared next to a person complaining about cold tea.
- Root cause: every scene got the product photos. An image model draws what it is given, whatever the text says.
- Rule: send a reference image only to the scenes that show that thing, and say in the others that it is absent.
- Enforced by: `studio/tests/t28-modelos.test.ts`, `studio/tests/t22-produccion.test.ts`

## L66 — A clip refused by moderation counted as a passing failure (#62)
- Symptom: Seedance 2.0 Mini failed with `invalidProviderContent`, and the engine would have tried again.
- Root cause: only `rejectedContent` was treated as a refusal. The model makers and the older models use other codes.
- Rule: list every refusal code the provider documents, and never repeat a refused request as it is.
- Enforced by: `studio/tests/t28-runware.test.ts`

## L67 — Five Grok Bot voices were declared lost and paid for twice (#67)
- Symptom: in the first full video with Grok Bot, the 5 voices sent together took 8 to 14 minutes. The studio gave up at 6, asked for all 5 again, and the voice step lasted 14 minutes and used 10 runs.
- Root cause: one patience for every kind of job, measured before any voice had been timed. The 15-second voice limit was also outdated: the routine now uses a text-to-speech program, so the narration did not need one run per scene.
- Rule: measure patience and limits per kind of job, with the parallel load of a real video, and measure them again when the service changes how it works.
- Enforced by: `studio/tests/t07-grokbot.test.ts`, `studio/tests/t28-modelos.test.ts`

## L68 — A video showed "CAFE" and "LLEVATELO" on screen (#71)
- Symptom: the MOTITA video had no accents, no opening question marks and no capital letters in any subtitle or on the closing card.
- Root cause: the text model wrote the whole script without accents. The prompt never asked for full spelling, and the review checked length, figures and language, but not spelling.
- Rule: text that reaches the screen is reviewed for spelling too. Ask for it in the prompt and request the script again when it arrives without accents.
- Enforced by: `studio/tests/t11-guion.test.ts`

## L69 — A brand called ZUMBI turned a man into a zombie (#71)
- Symptom: in the last scene of the ZUMBI blender video, the man grew wounds and rotten skin while he held the product.
- Root cause: the clip prompt used the brand name inside the scene description, and the model read it as "zombie". Nothing said that it was only a name, and clips are not reviewed.
- Rule: every image and clip request states that the brand is only a name, and that people end with the look they started with. Watch every clip before delivering.
- Enforced by: `studio/tests/t28-modelos.test.ts`

## L70 — People changed from scene to scene in quick videos
- Symptom: in the TORTILÍN and ZUMBI videos the same character had another face, hair or clothes in each scene, and the dog in MOTITA changed color.
- Root cause: every scene image was generated at the same time, with only a written description in common. Only the product had a reference image.
- Rule: the script lists its characters once, and each scene names who is in it. The first image that shows a character is the reference for the rest, and the reviewer compares against it.
- Enforced by: `studio/tests/t12-escenas.test.ts`, `studio/tests/t15-v1.test.ts`

## L71 — Broken clips and songs reached the finished video without a warning
- Symptom: a man turned into a zombie in one clip, and a song skipped its first two lines. The studio reported the first as fine and only said it "could not check" the second.
- Root cause: images were reviewed, but nothing looked at the clip after it was animated. The song was only checked when the engine returned the words, and ACE-Step does not.
- Rule: three frames of each clip are compared with its first image, and the person is told what broke. A song without words is transcribed and compared with its lyrics, and is requested again when a line is missing.
- Enforced by: `studio/tests/t31-revisar-clips.test.ts`, `studio/tests/t21-musical.test.ts`

## L72 — The clip review shipped with two browser tests still expecting the old count
- Symptom: PR 75 was opened with all unit tests green, and two browser tests failed because rehacer now costs one more execution.
- Root cause: the browser suite was not run before opening the PR. The numbers a person sees on screen are only checked there.
- Rule: run the unit shards and the browser suite together before every PR, also when only the server changed.
- Enforced by: `.claude/skills/aprendizajes/SKILL.md`, `studio/e2e/t19-videos.spec.ts`

## L73 — A busy CI runner failed a test that only needed more time
- Symptom: "una caída a media revisión" failed once in CI on a pull request that only changed the interface.
- Root cause: `expect.poll` gives up after one second by default, and the runner needed slightly more to reach the expected state.
- Rule: waits for a state use a generous limit set once for the whole suite. They still return as soon as the state is reached.
- Enforced by: `studio/vitest.config.ts`

## L74 — Subtitles covered the brand on the product (#85)
- Symptom: in the TORTILÍN video the subtitles sat on the product, touching its name, in two of three scenes.
- Root cause: every scene used the same height, although the image review had already looked at the picture and knew where the product was.
- Rule: the image review also reports where the brand, the product and the faces are, and each scene picks one free band inside the safe zone. When it is not known, the usual height stays. A bad value there never costs another review.
- Enforced by: `studio/tests/t85-errores.test.ts`

## L75 — Shop signs in the background had made-up words (#85)
- Symptom: a sign read "TIENDIARONDEJDA" behind the people for the whole video.
- Root cause: the request said "no added text", which a street full of shops does not trigger. Nothing said how the signs should look.
- Rule: say what to draw instead of the unwanted thing: background signs are plain or out of focus. The reviewer does not reject an image for distant signs, since each correction is another paid image.
- Enforced by: `studio/tests/t85-errores.test.ts`

## L76 — The clip review reported a hand that was fine (#85)
- Symptom: it said "fused fingers" for a hand that, frame by frame, only moves and then closes loosely with four separate fingers.
- Root cause: any problem marked as serious became a warning, with no certainty, no place and no need to appear twice. Vision models see deformed fingers in motion blur and closed hands.
- Rule: a warning needs high certainty and the same defect in two of the three frames, and says where it is. The last two frames are close together so that damage at the end still counts.
- Enforced by: `studio/tests/t31-revisar-clips.test.ts`

## L77 — The reporter never asked anything in the street interview (#85)
- Symptom: the interviewee said all three lines.
- Root cause: with three scenes, the question and the answer were merged into one scene, where only one person may speak. Nothing checked who spoke.
- Rule: the question has its own scene, and the code checks that the reporter asks first and the other person answers. A script written by the user is not checked.
- Enforced by: `studio/tests/t11-guion.test.ts`

## L78 — The lowest price in the estimate was above the real cost
- Symptom: a three-scene street interview was quoted at 1.61 to 2.37 USD and cost 1.0855.
- Root cause: the minimum priced every short review as a full script and every spoken clip at its assumed length, not at the shorter length real lines have.
- Rule: the minimum uses what was measured on real orders, the maximum keeps the worst case, and every measured order becomes a test that must fall inside the range.
- Enforced by: `studio/tests/t80-calidad.test.ts`

## L79 — The studio stayed open after signing out
- Symptom: after "Salir", opening the studio again showed the app instead of the sign-in page, and only once the build was old enough. CI failed while the same test passed locally.
- Root cause: the HTML page was served with `Last-Modified` and no `Cache-Control`, so the browser kept its own copy for a time that grows with the age of the file. A new release could also show the previous version.
- Rule: HTML is served with `Cache-Control: no-store`. A test that depends on browser caching ages the build first.
- Enforced by: `studio/e2e/t32-modos.spec.ts`
