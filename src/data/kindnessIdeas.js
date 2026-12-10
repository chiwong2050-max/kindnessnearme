'use strict';

/**
 * Curated, family-safe, everyday kindness ideas.
 * One is shown per day (Australia/Melbourne time).
 * Nothing here asks anyone to visit a stranger's home, give a stranger a lift,
 * or provide personal care to someone they do not already know.
 */
const IDEAS = [
  'Smile and say thank you to a shop assistant.',
  'Check in on a neighbour you already know.',
  'Drop unused clothes at a local op shop.',
  'Thank a volunteer for the work they do.',
  'Pick up a few pieces of litter on your street.',
  'Leave a kind note for a family member.',
  'Buy a coffee for a friend.',
  'Ring someone you have not spoken to in a while.',
  'Let a car merge in front of you in traffic.',
  'Donate a book you have finished to a street library.',
  'Put your shopping trolley back for the next person.',
  'Send a genuine compliment to a workmate.',
  'Bake something and share it with a neighbour you know.',
  'Help someone reach an item on a high shelf.',
  'Hold the door open for the person behind you.',
  'Water a plant for a neighbour who is away.',
  'Write a positive review for a local small business.',
  'Offer your seat on public transport.',
  'Take a moment to listen without interrupting.',
  'Put a spare umbrella in your bag to share one rainy day.',
  'Thank a teacher, nurse or carer you know.',
  'Leave a generous tip or a kind word for your server.',
  'Share a recipe with someone who would enjoy it.',
  'Pick up the phone and thank a family member.',
  'Offer to grab a colleague a glass of water.',
  'Tidy a shared space where you live or work.',
  'Save your spare change and drop it in a community collection tin.',
  'Put a kind comment on a local group post.',
  'Give a compliment to a stranger about something they made or wore.',
  'Ask a friend how they are really going, and listen.',
  'Bring in your neighbour\u2019s bins on bin day.',
  'Double a recipe and share the extra with someone nearby.',
  'Send a thank-you message to someone who helped you this week.',
  'Carry a spare reusable bag to give to someone who forgot theirs.',
  'Let someone with fewer items go ahead of you in the queue.',
  'Wave a driver into your lane and give them a smile.',
  'Leave a positive note inside a library book for the next reader.',
  'Donate spare pantry items to a local food collection point.',
  'Say good morning to your bus or tram driver.',
  'Pick up litter in your local park or beach.',
  'Write a card to thank a neighbour who helps your street.',
  'Offer your spot under shelter to someone waiting in the rain.',
  'Check that an older neighbour\u2019s bins are out and brought back in.',
  'Leave your change and a kind note for the next customer.',
  'Donate clean old towels to an animal shelter.',
  'Post an online review thanking a local cafe or shop.',
  'Send a kind message to a group chat you are part of.',
  'Invite a friend for a walk in a local park.',
  'Bring a box of tissues or sanitiser to your shared workplace.',
  'Send a happy photo memory to a friend who would smile.',
  'Help stack chairs or pack up after a community event.',
  'Offer an hour of your time at a local op shop.',
  'Leave a thank-you note for your postal worker.',
  'Give way to a cyclist with a friendly nod.',
  'Donate books to a school or community library.',
  'Bake biscuits and leave them in the staffroom for everyone.',
  'Refill the shared kettle or water cooler at work.',
  'Thank the cleaner or gardener you pass in your building.',
  'Call a grandparent or older relative just to chat.',
  'Ask a colleague if they need anything from the shops.',
  'Congratulate a colleague on something they did well.',
  'Offer to take a photo of a family at a lookout.',
  'Share plant cuttings or seeds with a gardening neighbour.',
  'Write a thank-you note to a teacher or coach you know.',
  'Text a friend having a hard week to say you are thinking of them.',
  'Leave a spare pen and sticky notes in the shared desk area.',
  'Stay calm and say \u201cno worries\u201d when something small goes wrong.',
  'Bring a hot drink to someone working outside in the cold.',
  'Leave the seat in a waiting room tidy for the next person.',
  'Give a genuine compliment to someone doing a difficult job.',
  'Send a friend a link to a song you know they love.',
  'Put an extra umbrella or poncho in the car to share.',
  'Offer to return a stray trolley to the bay on your way in.',
  'Thank a school crossing supervisor with a wave.',
  'Welcome a new neighbour you have already met with a friendly hello.',
  'Leave the shared kitchen bench clean for the next person.',
  'Buy a bunch of flowers for someone who needs cheering up.',
  'Save a recipe or gardening tip and pass it on to a friend.',
];

const MELBOURNE_TZ = 'Australia/Melbourne';

/** YYYY-MM-DD in Australia/Melbourne. */
function melbourneDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: MELBOURNE_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  return parts;
}

/** Stable index into IDEAS for a given day, so everyone sees the same idea. */
function ideaForDate(date = new Date()) {
  const key = melbourneDate(date);
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) % 100000;
  }
  const index = hash % IDEAS.length;
  return { date: key, index, text: IDEAS[index] };
}

function todayIdea(date = new Date()) {
  return ideaForDate(date).text;
}

module.exports = { IDEAS, MELBOURNE_TZ, melbourneDate, ideaForDate, todayIdea };
