/** ObjectId never crosses the API boundary: _id becomes a string id, __v goes. */
export function stripInternals(doc, ret) {
  ret.id = String(ret._id);
  delete ret._id;
  delete ret.__v;
  return ret;
}
