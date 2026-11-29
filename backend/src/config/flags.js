/** Switches the team can flip in HQ without a release. Sensitive ones need a second person's approval. */
export const FLAGS = {
  signups_paused: { label: 'Pause new sign-ups', description: 'New accounts are refused with a short notice; members can still sign in.', sensitive: true },
  communities_paused: { label: 'Pause new communities', description: "Members can't start communities; existing ones work as usual.", sensitive: false },
};

export const FLAG_KEYS = Object.keys(FLAGS);
