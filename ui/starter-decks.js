// Starter flashcard decks, written for Ascent (not copied from a textbook or another deck).
// One line per card: "front | back | topic". The front is English and the back French, so each
// review practises producing the French (what Paper 1 writing needs), not just recognising it.
// Gender is on every noun (le/la, or (m.)/(f.) before a vowel). Imported through Decks → Import,
// which skips cards you already have, so adding a deck twice does nothing.
const STARTER_DECKS = {
  french: {
    name: "French ab initio: core vocabulary by theme",
    lines: `
the family | la famille | Identités
the brother | le frère | Identités
the sister | la sœur | Identités
the grandmother | la grand-mère | Identités
the (female) cousin | la cousine | Identités
I'm called… | je m'appelle… | Identités
tall | grand / grande | Identités
short (height) | petit / petite | Identités
funny | drôle | Identités
shy | timide | Identités
hard-working | travailleur / travailleuse | Identités
lazy | paresseux / paresseuse | Identités
kind | gentil / gentille | Identités
the hair | les cheveux (m.) | Identités
the eyes | les yeux (m.) | Identités
to wake up | se réveiller | Identités
to get up | se lever | Identités
to have breakfast | prendre le petit-déjeuner | Identités
to go to bed | se coucher | Identités
health | la santé | Identités
to be ill | être malade | Identités
I have a headache | j'ai mal à la tête | Identités
healthy (food) | sain / saine | Identités
to do sport | faire du sport | Identités
Swiss | suisse | Identités
the holidays | les vacances (f.) | Expériences
to travel | voyager | Expériences
the trip | le voyage | Expériences
abroad | à l'étranger | Expériences
the beach | la plage | Expériences
the mountains | la montagne | Expériences
the campsite | le camping | Expériences
the stay | le séjour | Expériences
the suitcase | la valise | Expériences
the plane | l'avion (m.) | Expériences
the train station | la gare | Expériences
the ticket | le billet | Expériences
last summer | l'été dernier | Expériences
I went | je suis allé(e) | Expériences
I visited | j'ai visité | Expériences
it was great | c'était génial | Expériences
the weather was nice | il faisait beau | Expériences
it was raining | il pleuvait | Expériences
free time, leisure | le loisir | Expériences
the party, the celebration | la fête | Expériences
the birthday | l'anniversaire (m.) | Expériences
to celebrate | fêter | Expériences
the souvenir, the memory | le souvenir | Expériences
the mobile phone | le portable | Ingéniosité humaine
the computer | l'ordinateur (m.) | Ingéniosité humaine
the screen | l'écran (m.) | Ingéniosité humaine
social media | les réseaux sociaux (m.) | Ingéniosité humaine
to download | télécharger | Ingéniosité humaine
to send a message | envoyer un message | Ingéniosité humaine
the website | le site web | Ingéniosité humaine
the password | le mot de passe | Ingéniosité humaine
the app | l'appli (f.) | Ingéniosité humaine
the newspaper | le journal | Ingéniosité humaine
the advert | la publicité | Ingéniosité humaine
the TV programme | l'émission (f.) | Ingéniosité humaine
the series | la série | Ingéniosité humaine
the bike | le vélo | Ingéniosité humaine
the car | la voiture | Ingéniosité humaine
public transport | les transports en commun (m.) | Ingéniosité humaine
by train | en train | Ingéniosité humaine
on foot | à pied | Ingéniosité humaine
dangerous | dangereux / dangereuse | Ingéniosité humaine
useful | utile | Ingéniosité humaine
addicted to | accro à | Ingéniosité humaine
the secondary school (15-18) | le lycée | Organisation sociale
the school subject | la matière | Organisation sociale
the timetable | l'emploi du temps (m.) | Organisation sociale
the homework | les devoirs (m.) | Organisation sociale
the teacher | le / la prof | Organisation sociale
the classroom | la salle de classe | Organisation sociale
the rule | la règle | Organisation sociale
the exam | l'examen (m.) | Organisation sociale
to pass an exam | réussir un examen | Organisation sociale
the job, the trade | le métier | Organisation sociale
the salary | le salaire | Organisation sociale
part-time | à temps partiel | Organisation sociale
the company | l'entreprise (f.) | Organisation sociale
the neighbourhood | le quartier | Organisation sociale
the (male) neighbour | le voisin | Organisation sociale
the town hall | la mairie | Organisation sociale
the library | la bibliothèque | Organisation sociale
the bookshop (not the library!) | la librairie | Organisation sociale
the shop | le magasin | Organisation sociale
the market | le marché | Organisation sociale
to volunteer | faire du bénévolat | Organisation sociale
the environment | l'environnement (m.) | Partage de la planète
pollution | la pollution | Partage de la planète
climate change | le changement climatique | Partage de la planète
global warming | le réchauffement climatique | Partage de la planète
to recycle | recycler | Partage de la planète
waste, rubbish | les déchets (m.) | Partage de la planète
the bin | la poubelle | Partage de la planète
to protect | protéger | Partage de la planète
to waste | gaspiller | Partage de la planète
energy | l'énergie (f.) | Partage de la planète
renewable | renouvelable | Partage de la planète
the forest | la forêt | Partage de la planète
the sea | la mer | Partage de la planète
endangered species | les espèces menacées (f.) | Partage de la planète
the drought | la sécheresse | Partage de la planète
the flood | l'inondation (f.) | Partage de la planète
poverty | la pauvreté | Partage de la planète
rights | les droits (m.) | Partage de la planète
equality | l'égalité (f.) | Partage de la planète
to save (water, energy) | économiser | Partage de la planète
organic | bio | Partage de la planète
the future | l'avenir (m.) | Partage de la planète
`,
  },
};
if (typeof module !== "undefined") module.exports = { STARTER_DECKS };
