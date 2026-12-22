// Builds the object a session works with ("session patient") from a generated
// character. Pure: the trait definitions (data/personality.json and
// data/functionality.json) are passed in, so the browser and Node share it.

export function personalityDomainSummary(personalityTraits, p){
  return personalityTraits.map(trait => {
    const values = trait.facets.map(facet => p[facet.key]);
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    return `${trait.name}: ${avg.toFixed(1)}`;
  }).join(', ');
}

export function personalityDomainScores(personalityTraits, p){
  return Object.fromEntries(personalityTraits.map(trait => {
    const values = trait.facets.map(facet => p[facet.key]);
    return [trait.key, +(values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)];
  }));
}

export function functionalSummary(functionalTraits, f){
  return functionalTraits.map(trait => `${trait.name}: ${f[trait.key].toFixed(1)}`).join(', ');
}

// Everything the chat and the case engine need about one character, and
// nothing about the rest of the population.
export function buildSessionPatient(ch, { personalityTraits, functionalTraits, openingMode, durationMinutes }){
  return {
    id: ch.id,
    name: ch.name,
    gender: ch.gender,
    ageRange: ch.ageRange,
    age: ch.age,
    education: ch.education,
    socioeconomic: ch.socioeconomic,
    occupation: ch.occupation,
    hobby: ch.hobby,
    sexualOrientation: ch.sexualOrientation,
    physicalHealth: ch.physicalHealth,
    hereditaryPsychopathologyTendencies: ch.hereditaryPsychopathologyTendencies,
    communicationStyle: ch.communicationStyle,
    communicationRegion: ch.communicationRegion,
    reasonForFirstVisit: ch.reasonForFirstVisit,
    personalitySummary: personalityDomainSummary(personalityTraits, ch.personality),
    personalityDomains: personalityDomainScores(personalityTraits, ch.personality),
    // Raw facet and functionality scores feed the hidden symptom network. They
    // never reach the anamnese panel.
    personality: ch.personality,
    functional: ch.functional,
    functionalSummary: functionalSummary(functionalTraits, ch.functional),
    insight_level: ch.insight_level,
    openingMode,
    durationMinutes,
    rapport: ch.rapport,
    stories: ch.stories,
    life: ch.life
  };
}
