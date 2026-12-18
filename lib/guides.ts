// S&C's own training and nutrition guides, shown in the app's Resources area. They are fixed PDFs in private-guides (NOT in public, so they cannot be found or downloaded without signing in),
// so there is nothing to store and nothing a gym can edit. They carry the S&C name and logo, so only the primary gym's members are shown them.
// Owner decision 2026-12-17: no gym may put its own logo on them, so nobody can pass them off as their own.

import { createHmac, timingSafeEqual } from "crypto";
import path from "path";

import { getConfiguredSessionSecret } from "./app-config";

export interface Guide {
  id: string;
  title: string;
  topic: "Nutrition" | "Training" | "Recovery" | "Mindset" | "Women's health";
  summary: string;
  /** The file in private-guides. */
  file: string;
}

export const GUIDES: readonly Guide[] = [
  { id: "energy-balance", title: "Energy balance, explained simply", topic: "Nutrition", summary: "Calories in and out, and how to check your targets against real life.", file: "01-energy-balance.pdf" },
  { id: "nutrient-timing", title: "Nutrient timing: what actually matters", topic: "Nutrition", summary: "Protein and carbs around training, without the myths.", file: "02-nutrient-timing.pdf" },
  { id: "periodisation", title: "Periodisation: planning your training year", topic: "Training", summary: "Linear, undulating and block plans, and when to back off.", file: "03-periodisation.pdf" },
  { id: "speed-training", title: "Speed training for everyone", topic: "Training", summary: "Acceleration, top speed and a simple starter session.", file: "04-speed-training.pdf" },
  { id: "velocity-based-training", title: "Velocity-based training: lifting by bar speed", topic: "Training", summary: "Using bar speed to pick loads and stop sets.", file: "05-velocity-based-training.pdf" },
  { id: "motivation", title: "Staying motivated, the practical way", topic: "Mindset", summary: "Choice, progress and belonging, and goals that help.", file: "06-motivation.pdf" },
  { id: "mobility-and-flexibility", title: "Mobility and flexibility", topic: "Recovery", summary: "Quick checks, what works, and how to warm up and cool down.", file: "07-mobility-and-flexibility.pdf" },
  { id: "eating-for-injury-recovery", title: "Eating well while you recover from injury", topic: "Nutrition", summary: "Protein, energy and nutrients that matter when you're injured.", file: "08-eating-for-injury-recovery.pdf" },
  { id: "power-training", title: "Power training: strong and fast", topic: "Training", summary: "Jumps, throws and fast lifts, with a 6-week starter plan.", file: "09-power-training.pdf" },
  { id: "eccentric-training", title: "Eccentric training: the lowering phase", topic: "Training", summary: "Tempo reps, Nordic curls and tendon-friendly loading, without the soreness.", file: "10-eccentric-training.pdf" },
  { id: "female-physiology", title: "Female physiology and training", topic: "Women's health", summary: "Cycle, contraception, bone and life stages, and what the research says.", file: "11-female-physiology.pdf" },
  { id: "low-energy-availability", title: "Low energy availability: fuelling enough", topic: "Women's health", summary: "Warning signs, why it matters for men and women, and what to do.", file: "12-low-energy-availability.pdf" },
  { id: "hydration", title: "Hydration for training", topic: "Nutrition", summary: "How much to drink, finding your sweat rate, and when not to overdo it.", file: "13-hydration.pdf" },
  { id: "micronutrients", title: "Vitamins and minerals for active people", topic: "Nutrition", summary: "Iron, vitamin D, calcium and more: food first, supplements second.", file: "14-micronutrients.pdf" },
  { id: "sport-psychology", title: "Sport psychology: simple mental skills", topic: "Mindset", summary: "Breathing, goals, self-talk, imagery and a pre-performance routine.", file: "15-sport-psychology.pdf" },
  { id: "acl-return-to-play", title: "ACL injury: returning to play", topic: "Recovery", summary: "Stages of rehab and the tests that show you are ready.", file: "16-acl-return-to-play.pdf" },
  { id: "training-in-pregnancy", title: "Training in pregnancy", topic: "Women's health", summary: "What is safe, how hard, and what changes each trimester.", file: "17-training-in-pregnancy.pdf" },
  { id: "return-to-exercise-after-birth", title: "Returning to exercise after birth", topic: "Women's health", summary: "A gentle 12-week return, pelvic floor, running and feeding.", file: "18-return-to-exercise-after-birth.pdf" },
  { id: "protein", title: "Protein: how much, when, which", topic: "Nutrition", summary: "Daily targets, spreading it out, and plant-based protein that works.", file: "19-protein.pdf" },
  { id: "carbohydrates", title: "Carbohydrates: fuel for training", topic: "Nutrition", summary: "How much you need, and what to eat before, during and after.", file: "20-carbohydrates.pdf" },
  { id: "supplements-what-works", title: "Supplements: what works, what doesn't", topic: "Nutrition", summary: "Creatine, caffeine and vitamin D, what to skip, and how to stay safe.", file: "21-supplements-what-works.pdf" },
  { id: "sleep", title: "Sleep: your best recovery tool", topic: "Recovery", summary: "How much you need, what damages it, and habits that help.", file: "22-sleep.pdf" },
  { id: "stress-and-anxiety", title: "Stress and anxiety: coping that works", topic: "Mindset", summary: "Quick tools, lasting habits, and when to ask for help.", file: "23-stress-and-anxiety.pdf" },
  { id: "conditioning", title: "Conditioning: build your engine", topic: "Training", summary: "The three energy systems, interval sessions and a simple weekly plan.", file: "24-conditioning.pdf" },
  { id: "bone-health", title: "Bone health: build it, keep it", topic: "Training", summary: "The best exercise for bone, calcium and vitamin D, and spotting stress fractures.", file: "25-bone-health.pdf" },
  { id: "contraception-and-training", title: "Contraception and your training", topic: "Women's health", summary: "The main types, what the research says, and questions for your doctor.", file: "26-contraception-and-training.pdf" },
  { id: "heart-health", title: "Heart health: blood pressure and cholesterol", topic: "Recovery", summary: "Know your numbers, what exercise and food do, and when to get help.", file: "27-heart-health.pdf" },
  { id: "blood-sugar", title: "Blood sugar and type 2 diabetes", topic: "Nutrition", summary: "How exercise and food keep blood sugar steady, and what to check.", file: "28-blood-sugar.pdf" },
  { id: "fat-loss", title: "Fat loss: what actually works", topic: "Nutrition", summary: "Pace, protein, muscle, fasting and fad diets, and keeping it off.", file: "29-fat-loss.pdf" },
  { id: "nutrition-myths", title: "Nutrition myths: what the evidence says", topic: "Nutrition", summary: "Protein, carbs, fat, breakfast, soy, eggs and detoxes, answered.", file: "30-nutrition-myths.pdf" },
  { id: "strength-training-for-young-people", title: "Strength training for kids and teens", topic: "Training", summary: "Why it is safe, what a good programme looks like, and for parents.", file: "31-strength-training-for-young-people.pdf" },
  { id: "sore-muscles", title: "Sore muscles: what really helps", topic: "Recovery", summary: "Why it happens, what works, and when soreness is a warning sign.", file: "32-sore-muscles.pdf" },
  { id: "lower-body-stability", title: "Hips and knees: side-to-side strength", topic: "Training", summary: "Self-checks and exercises for steadier knees and stronger hips.", file: "33-lower-body-stability.pdf" },
  { id: "supplements-in-pregnancy", title: "Pregnancy and breastfeeding: supplements and caffeine", topic: "Women's health", summary: "What is recommended, what is fine, and what to avoid.", file: "34-supplements-in-pregnancy.pdf" },
  { id: "building-muscle", title: "Building muscle: what the research says", topic: "Training", summary: "Hard sets, protein, recovery and realistic progress, for everyone.", file: "35-building-muscle.pdf" },
  { id: "strength-training-beginners", title: "Strength training: your first 12 weeks", topic: "Training", summary: "Six movements and a simple 12-week plan for new lifters.", file: "36-strength-training-beginners.pdf" },
  { id: "plant-based-athletes", title: "Plant-based eating for active people", topic: "Nutrition", summary: "Protein, B12, iron and more, with meal ideas and easy swaps.", file: "37-plant-based-athletes.pdf" },
  { id: "menopause-and-training", title: "Menopause: training and feeling well", topic: "Women's health", summary: "Strength, bone, sleep, mood and questions for your doctor.", file: "38-menopause-and-training.pdf" },
  { id: "mens-health", title: "Men's health: testosterone, mood, fatherhood", topic: "Recovery", summary: "What really affects testosterone, new-dad changes, and checks worth having.", file: "39-mens-health.pdf" },
  { id: "alcohol-and-training", title: "Alcohol and your training", topic: "Recovery", summary: "Effects on recovery and sleep, hangovers, and smarter choices.", file: "40-alcohol-and-training.pdf" },
  { id: "warm-up-and-injury-prevention", title: "Warm-up and injury prevention", topic: "Training", summary: "A 10-minute warm-up and what actually reduces injuries.", file: "41-warm-up-and-injury-prevention.pdf" },
  { id: "training-as-you-get-older", title: "Training as you get older", topic: "Training", summary: "Strength, power and balance to stay steady and independent.", file: "42-training-as-you-get-older.pdf" },
  { id: "low-back-pain", title: "Low back pain: what to do about it", topic: "Recovery", summary: "Why it happens, why scans mislead, and staying active to recover.", file: "43-low-back-pain.pdf" },
  { id: "tendon-and-joint-pain-lifting", title: "Tendon, shoulder and elbow pain when you train", topic: "Recovery", summary: "Why rest backfires and how gradual loading helps tendons recover.", file: "44-tendon-and-joint-pain-lifting.pdf" },
  { id: "weight-loss-medicines-and-muscle", title: "Weight-loss medicines and keeping your muscle", topic: "Nutrition", summary: "What GLP-1 medicines do, and how strength training and protein protect muscle.", file: "45-weight-loss-medicines-and-muscle.pdf" },
  { id: "keeping-weight-off", title: "Keeping weight off: and measuring progress", topic: "Nutrition", summary: "Why weight returns, and better ways to track than the scale.", file: "46-keeping-weight-off.pdf" },
  { id: "plateaus-and-overtraining", title: "Stalled progress: plateaus and overtraining", topic: "Training", summary: "What overtraining really is and a checklist to get moving again.", file: "47-plateaus-and-overtraining.pdf" },
  { id: "cardio-and-strength-together", title: "Cardio and strength: doing both well", topic: "Training", summary: "What the research says about combining running, cycling and lifting.", file: "48-cardio-and-strength-together.pdf" },
  { id: "short-workouts-no-time", title: "Short workouts: when you have no time", topic: "Training", summary: "Effective 10 to 30 minute sessions, rest periods and busy-week plans.", file: "49-short-workouts-no-time.pdf" },
  { id: "pelvic-floor-and-training", title: "Pelvic floor health: leaks, heaviness and training", topic: "Women's health", summary: "Why symptoms happen, how to train the pelvic floor, and when to get help.", file: "50-pelvic-floor-and-training.pdf" },
  { id: "creatine", title: "Creatine: what it does and who it's for", topic: "Nutrition", summary: "How to take it, who benefits, and the myths about kidneys, hair and water.", file: "51-creatine.pdf" },
  { id: "caffeine-and-pre-workout", title: "Caffeine and pre-workout: how much helps, how much hurts", topic: "Nutrition", summary: "A useful dose, safe limits, sleep, and who should be careful.", file: "52-caffeine-and-pre-workout.pdf" },
  { id: "hip-and-knee-pain-osteoarthritis", title: "Hip and knee pain: osteoarthritis and exercise", topic: "Recovery", summary: "Why exercise is first-line care, how much pain is okay, and when to get checked.", file: "53-hip-and-knee-pain-osteoarthritis.pdf" },
  { id: "ankle-sprains", title: "Ankle sprains: getting back to training safely", topic: "Recovery", summary: "When to get an X-ray, early movement, a staged rehab plan and return checks.", file: "54-ankle-sprains.pdf" },
  { id: "coming-back-after-a-break", title: "Coming back after a break: illness, holidays and life", topic: "Training", summary: "How much you really lose, the minimum to keep it, and how to restart.", file: "55-coming-back-after-a-break.pdf" },
  { id: "sets-reps-effort-rest", title: "Sets, reps, effort and rest: how to choose", topic: "Training", summary: "Simple research-based rules for load, reps in reserve, weekly sets and rest.", file: "56-sets-reps-effort-rest.pdf" },
  { id: "pcos-and-training", title: "PCOS: training, food and feeling well", topic: "Women's health", summary: "What PCOS is, how exercise helps, and what to ask your doctor.", file: "57-pcos-and-training.pdf" },
  { id: "period-pain-and-endometriosis", title: "Period pain, heavy periods and endometriosis", topic: "Women's health", summary: "What is normal, training on hard days, iron, and when to get help.", file: "58-period-pain-and-endometriosis.pdf" },
  { id: "intermittent-fasting", title: "Intermittent fasting: does it work, and is it for you?", topic: "Nutrition", summary: "What trials show, how to protect muscle, and who should avoid fasting.", file: "59-intermittent-fasting.pdf" },
  { id: "fibre-and-gut-health", title: "Fibre, gut health and bloating", topic: "Nutrition", summary: "How much you need, how to add it without discomfort, and when to see a doctor.", file: "60-fibre-and-gut-health.pdf" },
  { id: "eating-to-gain-weight", title: "Eating to gain weight: building size without the guesswork", topic: "Nutrition", summary: "How big a surplus, how fast to gain, and ways to eat more.", file: "61-eating-to-gain-weight.pdf" },
  { id: "recovery-tools", title: "Ice baths, saunas, massage guns: what recovery tools do", topic: "Recovery", summary: "What the research says about cold, heat, massage, rolling and compression.", file: "62-recovery-tools.pdf" },
  { id: "cycle-syncing", title: "Cycle syncing: what the evidence says", topic: "Women's health", summary: "Why rigid phase-based training is not supported, and what to do instead.", file: "63-cycle-syncing.pdf" },
  { id: "hot-flushes-and-night-sweats", title: "Hot flushes and night sweats: what helps", topic: "Women's health", summary: "Why they happen, practical steps, relaxation methods and medical options.", file: "64-hot-flushes-and-night-sweats.pdf" },
  { id: "push-ups-and-pull-ups", title: "Your first push-up and pull-up: step-by-step progressions", topic: "Training", summary: "Clear progressions and weekly plans for both, with troubleshooting.", file: "65-push-ups-and-pull-ups.pdf" },
  { id: "exercising-when-sick", title: "Should you train when you're sick?", topic: "Recovery", summary: "A simple check for rest or movement, and a staged return, including after COVID.", file: "66-exercising-when-sick.pdf" },
  { id: "midlife-weight-and-body-shape", title: "Midlife weight and body shape: what is really going on", topic: "Women's health", summary: "What changes at menopause and what does not, and what actually helps.", file: "67-midlife-weight-and-body-shape.pdf" },
  { id: "menopause-hormone-therapy", title: "Menopause hormone therapy (HRT): what to know and what to ask", topic: "Women's health", summary: "Benefits, risks, forms, and how to prepare for the conversation with your doctor.", file: "68-menopause-hormone-therapy.pdf" },
  { id: "sleep-in-menopause", title: "Sleep in menopause: why 3am happens, and what helps", topic: "Women's health", summary: "Why sleep breaks up in midlife, practical fixes, and when to get help.", file: "69-sleep-in-menopause.pdf" },
  { id: "pregnancy-and-heavy-lifting", title: "Pregnancy and heavy lifting: what the research says", topic: "Women's health", summary: "How heavy is sensible, the adjustments to make, and the stop signs.", file: "70-pregnancy-and-heavy-lifting.pdf" },
  { id: "c-section-recovery", title: "After a C-section: recovery and returning to exercise", topic: "Women's health", summary: "Wound care, lifting limits, a staged return to movement, and warning signs.", file: "71-c-section-recovery.pdf" },
  { id: "breastfeeding-and-weight-loss", title: "Breastfeeding and weight loss: what to expect", topic: "Women's health", summary: "Why results vary, safe ways to lose weight, and protecting your milk supply.", file: "72-breastfeeding-and-weight-loss.pdf" },
  { id: "thyroid-and-training", title: "Hashimoto's and underactive thyroid: training, food and feeling well", topic: "Recovery", summary: "Signs, diagnosis, why treatment is medical, and how to train and eat.", file: "73-thyroid-and-training.pdf" },
  { id: "fuelling-female-athletes", title: "Fuelling female athletes: endurance, strength and power", topic: "Nutrition", summary: "Energy, carbohydrate, protein and fat ranges, and signs of under-fuelling.", file: "74-fuelling-female-athletes.pdf" },
  { id: "perimenopause", title: "Perimenopause: how to tell, and what helps", topic: "Women's health", summary: "What the transition is, how it is diagnosed, and where to start.", file: "75-perimenopause.pdf" },
  { id: "menopause-and-brain-health", title: "Menopause and brain health: brain fog, memory and what helps", topic: "Women's health", summary: "Why thinking can feel foggy at midlife, and the habits that protect your brain.", file: "76-menopause-and-brain-health.pdf" },
  { id: "diastasis-recti", title: "Diastasis recti: the tummy gap, explained", topic: "Women's health", summary: "What it is, why it is normal, and how to train around it.", file: "77-diastasis-recti.pdf" },
  { id: "midlife-joint-pain", title: "Joint pain at midlife: why it happens and what to do", topic: "Recovery", summary: "Causes, what helps, and how to keep training with sore joints.", file: "78-midlife-joint-pain.pdf" },
  { id: "midlife-mood-and-menopause", title: "Mood swings at midlife: when it is hormones, and when to get help", topic: "Mindset", summary: "Why mood swings in perimenopause, what helps, and when to get support.", file: "79-midlife-mood-and-menopause.pdf" },
  { id: "hiit-and-impact-training-midlife", title: "HIIT and impact training at midlife: are they worth it?", topic: "Training", summary: "What intervals and jumping do for fat, heart and bone, and how to start safely.", file: "80-hiit-and-impact-training-midlife.pdf" },
  { id: "finding-a-menopause-informed-provider", title: "Finding menopause help you can trust: who to see, and who to avoid", topic: "Women's health", summary: "Who can help, warning signs of unreliable advice, and how to prepare.", file: "81-finding-a-menopause-informed-provider.pdf" },
  { id: "menopause-and-sexual-health", title: "Menopause and sexual health: what changes, and what helps", topic: "Women's health", summary: "Dryness, pain and desire changes, and the treatments that work.", file: "82-menopause-and-sexual-health.pdf" },
  { id: "testosterone-and-menopause", title: "Testosterone and menopause: what it does, and who it may help", topic: "Women's health", summary: "What the evidence says about testosterone therapy for women at midlife.", file: "83-testosterone-and-menopause.pdf" },
  { id: "cortisol-stress-and-menopause", title: "Cortisol, stress and menopause: separating fact from fear", topic: "Mindset", summary: "What cortisol really does, why adrenal fatigue is a myth, and what helps.", file: "84-cortisol-stress-and-menopause.pdf" },
  { id: "keto-and-low-carb-diets", title: "Keto and low-carb diets: what they do, and who should be careful", topic: "Nutrition", summary: "What ketosis is, what the evidence shows, and the downsides.", file: "85-keto-and-low-carb-diets.pdf" },
  { id: "plant-protein-for-women", title: "Plant protein for women: getting enough, at any age", topic: "Nutrition", summary: "How much protein you need and the best plant sources to get it.", file: "86-plant-protein-for-women.pdf" },
  { id: "cardio-for-health", title: "Cardio for health: how much, how hard, and what about Zone 2?", topic: "Training", summary: "Weekly targets, how to judge effort, and fitting cardio in.", file: "87-cardio-for-health.pdf" },
  { id: "eating-well-while-travelling", title: "Eating well while travelling: protein and fuel on the move", topic: "Nutrition", summary: "Practical ideas for road trips, flights, trains, hotels and restaurants.", file: "88-eating-well-while-travelling.pdf" },
  { id: "gut-health-at-midlife", title: "Gut health at midlife: bloating, constipation and what changes", topic: "Nutrition", summary: "Why digestion changes, what helps, and when to see a doctor.", file: "89-gut-health-at-midlife.pdf" },
  { id: "hydration-at-midlife", title: "Hydration at midlife: thirst, electrolytes and the bladder balance", topic: "Nutrition", summary: "Why fluid balance changes and how to get it right without over-drinking.", file: "90-hydration-at-midlife.pdf" },
  { id: "recovery-at-midlife", title: "Recovery at midlife: why it slows and how to keep training", topic: "Recovery", summary: "Why recovery changes, how to tell if you are recovering, and what helps.", file: "91-recovery-at-midlife.pdf" },
  { id: "pelvic-floor-in-pregnancy", title: "Your pelvic floor in pregnancy: what to do, and what to watch", topic: "Women's health", summary: "Leaking and pressure in pregnancy, simple exercises, and when to get checked.", file: "92-pelvic-floor-in-pregnancy.pdf" },
  { id: "pelvic-floor-after-birth", title: "Your pelvic floor after birth: healing, rebuilding and getting help", topic: "Women's health", summary: "What to expect, how to rebuild, and when to see a physio.", file: "93-pelvic-floor-after-birth.pdf" },
  { id: "pelvic-floor-in-menopause", title: "Your pelvic floor in menopause: leaks, urgency, heaviness and what helps", topic: "Women's health", summary: "Why the pelvic floor changes at midlife and the treatments that work.", file: "94-pelvic-floor-in-menopause.pdf" },
  { id: "eating-for-menopause", title: "Eating for menopause: a few high-impact habits", topic: "Nutrition", summary: "The simple food habits that make the biggest difference at midlife.", file: "95-eating-for-menopause.pdf" },
  { id: "your-hormones-in-the-menopause-transition", title: "Your hormones in the menopause transition: what is actually changing", topic: "Women's health", summary: "Which hormones change, in what order, and what that means for you.", file: "96-your-hormones-in-the-menopause-transition.pdf" },
  { id: "build-a-balanced-plate", title: "Build a balanced plate: portions without the maths", topic: "Nutrition", summary: "A simple hand-based way to build meals, with plant-based options.", file: "97-build-a-balanced-plate.pdf" },
  { id: "menopause-or-ageing", title: "Menopause or ageing? Usually both", topic: "Women's health", summary: "Sorting weight, bone, joints, brain and flushes into what is hormones and what is age.", file: "98-menopause-or-ageing.pdf" },
  { id: "neck-and-shoulder-tension", title: "Neck and shoulder tension: desk life, training and what to do", topic: "Recovery", summary: "Why the neck and shoulders get tight and the exercises that help.", file: "99-neck-and-shoulder-tension.pdf" },
  { id: "shoulder-pain-and-overhead-lifting", title: "Shoulder pain and overhead lifting: keep training, smartly", topic: "Recovery", summary: "Rotator cuff related pain, what helps and how to adjust your lifts.", file: "100-shoulder-pain-and-overhead-lifting.pdf" },
  { id: "heel-and-foot-pain", title: "Heel and foot pain: plantar fasciitis and keeping active", topic: "Recovery", summary: "Causes, heel raise strengthening and how to stay fit while it settles.", file: "101-heel-and-foot-pain.pdf" },
  { id: "heavy-periods-and-iron", title: "Heavy periods and iron: tiredness, training and when to get checked", topic: "Women's health", summary: "What counts as heavy, low iron and training, and what to ask your doctor.", file: "102-heavy-periods-and-iron.pdf" },
  { id: "fertility-and-training", title: "Fertility and training: trying to conceive while staying strong", topic: "Women's health", summary: "How exercise and fuelling affect fertility, and when to get help.", file: "103-fertility-and-training.pdf" },
  { id: "shift-work-and-training", title: "Shift work and training: sleep, food and energy on odd hours", topic: "Recovery", summary: "Practical sleep, food and training tips for nights and rotating shifts.", file: "104-shift-work-and-training.pdf" },
  { id: "food-body-image-and-training", title: "Food, body image and training: when it stops being healthy", topic: "Mindset", summary: "Warning signs, a simple self-check, and where to find support.", file: "105-food-body-image-and-training.pdf" },
  { id: "starting-to-run", title: "Starting to run: build the habit without getting hurt", topic: "Training", summary: "A 12-week run-walk plan, gear, strength work and avoiding injury.", file: "106-starting-to-run.pdf" },
  { id: "knee-pain-and-squatting", title: "Knee pain and squatting: patellofemoral pain and how to keep training", topic: "Recovery", summary: "Pain around the kneecap, the exercises that help, and how to adjust squats.", file: "107-knee-pain-and-squatting.pdf" },
  { id: "elbow-and-wrist-pain", title: "Elbow and wrist pain: tennis elbow, gripping and lifting", topic: "Recovery", summary: "Tendon overload at the elbow and wrist, and how to load it back.", file: "108-elbow-and-wrist-pain.pdf" },
  { id: "squat-hinge-deadlift-basics", title: "Squat, hinge and deadlift basics: move well, lift safely", topic: "Training", summary: "How to start these lifts, the myths to ignore, and how to progress.", file: "109-squat-hinge-deadlift-basics.pdf" },
  { id: "building-habits-that-stick", title: "Building habits that stick: consistency without perfection", topic: "Mindset", summary: "How habits form and simple ways to keep them going.", file: "110-building-habits-that-stick.pdf" },
  { id: "reading-food-labels", title: "Reading food labels: a quick guide for the supermarket", topic: "Nutrition", summary: "What to check on a label, and which claims to be wary of.", file: "111-reading-food-labels.pdf" },
  { id: "meal-prep-and-batch-cooking", title: "Meal prep and batch cooking: eat well with less effort", topic: "Nutrition", summary: "Planning, batch cooking and safe storage, with vegan options.", file: "112-meal-prep-and-batch-cooking.pdf" },
  { id: "training-in-the-heat", title: "Training in the heat: stay safe, stay performing", topic: "Training", summary: "How to adapt, hydrate, and spot heat illness.", file: "113-training-in-the-heat.pdf" },
  { id: "sauna-and-cold-exposure", title: "Sauna and cold exposure: what the evidence says", topic: "Recovery", summary: "Likely benefits, the muscle-growth catch, and who should avoid them.", file: "114-sauna-and-cold-exposure.pdf" },
  { id: "outer-hip-pain", title: "Outer hip pain: gluteal tendon pain and how to train through it", topic: "Recovery", summary: "Why the outside of the hip hurts, what to avoid, and how to load it back.", file: "115-outer-hip-pain.pdf" },
  { id: "balance-and-preventing-falls", title: "Balance and preventing falls: train it like any other skill", topic: "Training", summary: "Balance progressions, strength work and ways to lower fall risk.", file: "116-balance-and-preventing-falls.pdf" },
  { id: "daily-steps-and-walking", title: "Daily steps and walking: how much is enough?", topic: "Training", summary: "What the research says about steps, pace and sitting less.", file: "117-daily-steps-and-walking.pdf" },
  { id: "breathing-exercises-for-calm", title: "Breathing exercises for calm: simple tools that work", topic: "Mindset", summary: "Five easy techniques for stress, sleep and recovery.", file: "118-breathing-exercises-for-calm.pdf" },
  { id: "vitamin-d-sun-and-food", title: "Vitamin D: sun, food and supplements", topic: "Nutrition", summary: "Who runs low, how much to take and what the research says.", file: "119-vitamin-d-sun-and-food.pdf" },
  { id: "omega-3-fish-oil-and-algae", title: "Omega-3, fish oil and algae: food first, then supplements?", topic: "Nutrition", summary: "What omega-3 does, and plant-based options for vegans.", file: "120-omega-3-fish-oil-and-algae.pdf" },
  { id: "sugar-and-sweeteners", title: "Sugar and sweeteners: what to know without the panic", topic: "Nutrition", summary: "How much sugar matters, what sweeteners do, and easy ways to cut back.", file: "121-sugar-and-sweeteners.pdf" },
  { id: "cravings-and-emotional-eating", title: "Cravings and emotional eating: understand them, do not fight them", topic: "Mindset", summary: "Why cravings happen, practical steps, and where to get help.", file: "122-cravings-and-emotional-eating.pdf" },
  { id: "grip-strength-and-healthy-ageing", title: "Grip strength and healthy ageing: why a strong hand matters", topic: "Training", summary: "What grip strength tells us and how to build it.", file: "123-grip-strength-and-healthy-ageing.pdf" },
  { id: "core-training-and-abs", title: "Core training and abs: what works, and what is a myth", topic: "Training", summary: "Why you cannot spot-reduce belly fat, and how to train the core well.", file: "124-core-training-and-abs.pdf" },
  { id: "muscle-cramps", title: "Muscle cramps: causes, relief and prevention", topic: "Recovery", summary: "What really causes cramps, how to ease them and when to get checked.", file: "125-muscle-cramps.pdf" },
  { id: "tracking-progress-beyond-the-scale", title: "Tracking progress beyond the scale: what to measure and why", topic: "Mindset", summary: "Better ways to track progress than weight alone.", file: "126-tracking-progress-beyond-the-scale.pdf" },
  { id: "tracking-calories-and-macros", title: "Tracking calories and macros: a tool, not a rule", topic: "Nutrition", summary: "When food tracking helps, how accurate it is, and who should avoid it.", file: "127-tracking-calories-and-macros.pdf" },
  { id: "eating-out-and-takeaways", title: "Eating out and takeaways: enjoy it and stay on track", topic: "Nutrition", summary: "Simple ordering habits and takeaway swaps without guilt.", file: "128-eating-out-and-takeaways.pdf" },
  { id: "training-on-little-sleep", title: "Training on little sleep: new parents, night shifts and rough weeks", topic: "Recovery", summary: "How to decide whether to train, and how to adjust.", file: "129-training-on-little-sleep.pdf" },
  { id: "exercise-and-low-mood", title: "Exercise and low mood: what it can do, and what it cannot", topic: "Mindset", summary: "What the research shows, how to start with low energy, and where to get help.", file: "130-exercise-and-low-mood.pdf" },
  { id: "beginner-12-week-programme", title: "A 12-week beginner programme: three full-body sessions a week", topic: "Training", summary: "A complete plan with exercises, sets, reps and progression.", file: "131-beginner-12-week-programme.pdf" },
  { id: "home-workouts-with-minimal-equipment", title: "Home workouts with minimal equipment: a full plan with dumbbells and bands", topic: "Training", summary: "A three-day home plan and ways to make it harder.", file: "132-home-workouts-with-minimal-equipment.pdf" },
  { id: "menopause-strength-programme", title: "A strength programme for menopause: 12 weeks to stronger bones and muscles", topic: "Women's health", summary: "A bone-friendly 12-week plan with notes on joints and impact.", file: "133-menopause-strength-programme.pdf" },
  { id: "upper-lower-four-day-programme", title: "A four-day upper and lower programme: the next step after the basics", topic: "Training", summary: "A four-day split with volume and progression guidance.", file: "134-upper-lower-four-day-programme.pdf" },
  { id: "returning-to-running-after-birth", title: "Returning to running after birth: a patient, step-by-step approach", topic: "Women's health", summary: "Readiness checks, a run-walk plan and warning signs.", file: "135-returning-to-running-after-birth.pdf" },
  { id: "prolapse-and-training", title: "Pelvic organ prolapse and training: what it is and how to keep exercising", topic: "Women's health", summary: "Symptoms, treatment options and how to adjust training.", file: "136-prolapse-and-training.pdf" },
  { id: "sports-bras-and-breast-health", title: "Sports bras and breast health: support, fit and comfort", topic: "Women's health", summary: "How to get the right fit and when to see a doctor.", file: "137-sports-bras-and-breast-health.pdf" },
  { id: "eating-for-strength-and-power", title: "Eating for strength and power: fuel heavy lifting and fast sport", topic: "Nutrition", summary: "Calories, protein, carbohydrate, timing and supplements.", file: "138-eating-for-strength-and-power.pdf" },
  { id: "vegan-nutrition-nutrients-to-watch", title: "Vegan and vegetarian nutrition: the nutrients to watch", topic: "Nutrition", summary: "B12, iron, iodine, calcium, vitamin D and omega-3.", file: "139-vegan-nutrition-nutrients-to-watch.pdf" },
  { id: "salt-and-blood-pressure", title: "Salt, potassium and blood pressure: what actually helps", topic: "Nutrition", summary: "How diet affects blood pressure and practical ways to cut salt.", file: "140-salt-and-blood-pressure.pdf" },
  { id: "collagen-and-joint-supplements", title: "Collagen and joint supplements: do they work?", topic: "Nutrition", summary: "What the studies show and what works better.", file: "141-collagen-and-joint-supplements.pdf" },
  { id: "protein-powders-and-bars", title: "Protein powders and bars: convenient tools, not essentials", topic: "Nutrition", summary: "When they help, how to choose, and safety.", file: "142-protein-powders-and-bars.pdf" },
  { id: "training-with-high-blood-pressure", title: "Training with high blood pressure: safe, effective exercise", topic: "Training", summary: "How exercise lowers blood pressure and how to lift safely.", file: "143-training-with-high-blood-pressure.pdf" },
  { id: "training-with-asthma", title: "Training with asthma: stay active and breathe easier", topic: "Training", summary: "Managing exercise-triggered symptoms and warming up well.", file: "144-training-with-asthma.pdf" },
  { id: "foam-rolling-and-self-massage", title: "Foam rolling and self-massage: what it does and does not do", topic: "Recovery", summary: "What the research shows and how to use it.", file: "145-foam-rolling-and-self-massage.pdf" },
  { id: "from-5k-to-10k", title: "From 5K to 10K: build distance and stay healthy", topic: "Training", summary: "A 10-week plan, easy-run rules and race week.", file: "146-from-5k-to-10k.pdf" },
  { id: "goal-setting-that-works", title: "Goal setting that works: from wishes to a plan", topic: "Mindset", summary: "Specific goals, process goals and tracking.", file: "147-goal-setting-that-works.pdf" },
  { id: "gym-anxiety-and-getting-started", title: "Gym anxiety and getting started: feeling at home in the gym", topic: "Mindset", summary: "Practical steps to build confidence.", file: "148-gym-anxiety-and-getting-started.pdf" },
  { id: "the-mental-side-of-injury", title: "The mental side of injury: coping, patience and returning with confidence", topic: "Mindset", summary: "Coping with injury and returning to training.", file: "149-the-mental-side-of-injury.pdf" },
  { id: "when-to-refer-red-flags-for-coaches", title: "Red flags and when to refer: a guide for coaches and trainers", topic: "Recovery", summary: "Warning signs, emergencies and how to refer.", file: "150-when-to-refer-red-flags-for-coaches.pdf" },
];

/** The sub-categories inside each topic, in the order the app shows them. Every guide must be listed once (the test checks it), so a new guide cannot be added without a place. */
export const GUIDE_GROUPS: Record<Guide["topic"], readonly { name: string; ids: readonly string[] }[]> = {
  "Training": [
    { name: "Getting started", ids: ["beginner-12-week-programme", "home-workouts-with-minimal-equipment", "upper-lower-four-day-programme", "strength-training-beginners", "squat-hinge-deadlift-basics", "push-ups-and-pull-ups", "short-workouts-no-time", "coming-back-after-a-break"] },
    { name: "Strength and muscle", ids: ["building-muscle", "sets-reps-effort-rest", "periodisation", "plateaus-and-overtraining", "eccentric-training", "core-training-and-abs", "lower-body-stability", "warm-up-and-injury-prevention"] },
    { name: "Speed and power", ids: ["speed-training", "power-training", "velocity-based-training"] },
    { name: "Cardio and running", ids: ["starting-to-run", "from-5k-to-10k", "cardio-for-health", "cardio-and-strength-together", "conditioning", "daily-steps-and-walking", "hiit-and-impact-training-midlife", "training-in-the-heat"] },
    { name: "Age and health", ids: ["strength-training-for-young-people", "training-as-you-get-older", "bone-health", "balance-and-preventing-falls", "grip-strength-and-healthy-ageing", "training-with-asthma", "training-with-high-blood-pressure"] },
  ],
  "Nutrition": [
    { name: "The basics", ids: ["build-a-balanced-plate", "energy-balance", "protein", "carbohydrates", "nutrient-timing", "micronutrients", "fibre-and-gut-health", "hydration", "nutrition-myths", "reading-food-labels", "sugar-and-sweeteners", "salt-and-blood-pressure", "blood-sugar"] },
    { name: "Weight and body composition", ids: ["fat-loss", "keeping-weight-off", "tracking-calories-and-macros", "intermittent-fasting", "keto-and-low-carb-diets", "weight-loss-medicines-and-muscle", "eating-to-gain-weight"] },
    { name: "Performance and supplements", ids: ["supplements-what-works", "creatine", "caffeine-and-pre-workout", "protein-powders-and-bars", "collagen-and-joint-supplements", "omega-3-fish-oil-and-algae", "vitamin-d-sun-and-food", "eating-for-strength-and-power", "fuelling-female-athletes", "eating-for-injury-recovery"] },
    { name: "Plant-based", ids: ["plant-based-athletes", "plant-protein-for-women", "vegan-nutrition-nutrients-to-watch"] },
    { name: "Everyday eating", ids: ["meal-prep-and-batch-cooking", "eating-out-and-takeaways", "eating-well-while-travelling"] },
    { name: "Midlife", ids: ["eating-for-menopause", "gut-health-at-midlife", "hydration-at-midlife"] },
  ],
  "Recovery": [
    { name: "Aches and injuries", ids: ["low-back-pain", "neck-and-shoulder-tension", "shoulder-pain-and-overhead-lifting", "elbow-and-wrist-pain", "outer-hip-pain", "hip-and-knee-pain-osteoarthritis", "knee-pain-and-squatting", "midlife-joint-pain", "tendon-and-joint-pain-lifting", "ankle-sprains", "heel-and-foot-pain", "acl-return-to-play", "when-to-refer-red-flags-for-coaches"] },
    { name: "Sleep and recovery", ids: ["sleep", "training-on-little-sleep", "shift-work-and-training", "sore-muscles", "muscle-cramps", "mobility-and-flexibility", "foam-rolling-and-self-massage", "recovery-tools", "sauna-and-cold-exposure", "recovery-at-midlife"] },
    { name: "Health and illness", ids: ["heart-health", "thyroid-and-training", "mens-health", "exercising-when-sick", "alcohol-and-training"] },
  ],
  "Mindset": [
    { name: "Motivation and habits", ids: ["motivation", "building-habits-that-stick", "goal-setting-that-works", "tracking-progress-beyond-the-scale", "sport-psychology", "the-mental-side-of-injury"] },
    { name: "Mood and stress", ids: ["stress-and-anxiety", "exercise-and-low-mood", "breathing-exercises-for-calm", "cortisol-stress-and-menopause", "midlife-mood-and-menopause"] },
    { name: "Food and confidence", ids: ["food-body-image-and-training", "cravings-and-emotional-eating", "gym-anxiety-and-getting-started"] },
  ],
  "Women's health": [
    { name: "Cycle and hormones", ids: ["female-physiology", "cycle-syncing", "contraception-and-training", "period-pain-and-endometriosis", "heavy-periods-and-iron", "pcos-and-training", "fertility-and-training", "low-energy-availability"] },
    { name: "Pregnancy", ids: ["training-in-pregnancy", "pregnancy-and-heavy-lifting", "supplements-in-pregnancy", "pelvic-floor-in-pregnancy"] },
    { name: "After birth", ids: ["return-to-exercise-after-birth", "returning-to-running-after-birth", "c-section-recovery", "pelvic-floor-after-birth", "diastasis-recti", "breastfeeding-and-weight-loss"] },
    { name: "Menopause", ids: ["perimenopause", "menopause-or-ageing", "your-hormones-in-the-menopause-transition", "menopause-and-training", "menopause-strength-programme", "hot-flushes-and-night-sweats", "sleep-in-menopause", "midlife-weight-and-body-shape", "menopause-hormone-therapy", "testosterone-and-menopause", "menopause-and-brain-health", "menopause-and-sexual-health", "pelvic-floor-in-menopause", "finding-a-menopause-informed-provider"] },
    { name: "Pelvic floor and breast health", ids: ["pelvic-floor-and-training", "prolapse-and-training", "sports-bras-and-breast-health"] },
  ],
};

export function guideGroup(guide: Pick<Guide, "id" | "topic">): { group: string; groupOrder: number } {
  const groups = GUIDE_GROUPS[guide.topic];
  const i = groups.findIndex((g) => g.ids.includes(guide.id));
  return i === -1 ? { group: "More", groupOrder: groups.length } : { group: groups[i].name, groupOrder: i };
}

export function findGuide(id: string): Guide | undefined {
  return GUIDES.find((g) => g.id === id);
}

export function guideFilePath(guide: Guide): string {
  return path.join(process.cwd(), "private-guides", guide.file);
}

/** How long a link handed to the app stays valid. */
export const GUIDE_LINK_LIFETIME_MS = 15 * 60 * 1000;

function linkSignature(id: string, expires: number): string {
  const secret = getConfiguredSessionSecret();
  if (!secret) throw new Error("SESSION_SECRET environment variable is not set.");
  return createHmac("sha256", secret).update(`guide-link:${id}:${expires}`).digest("hex");
}

/** A short-lived link to one guide, for the app's in-app browser (which cannot send the member's sign-in). Made fresh each time the list is fetched. */
export function signedGuidePath(id: string, now = Date.now()): string {
  const expires = now + GUIDE_LINK_LIFETIME_MS;
  return `/api/guides/${encodeURIComponent(id)}?e=${expires}&s=${linkSignature(id, expires)}`;
}

export function verifyGuideLink(id: string, expires: string | null, signature: string | null, now = Date.now()): boolean {
  if (!expires || !signature || !/^\d{1,15}$/.test(expires) || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const e = Number(expires);
  if (!Number.isFinite(e) || now >= e) return false;
  const expected = Buffer.from(linkSignature(id, e), "hex");
  const given = Buffer.from(signature, "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}
