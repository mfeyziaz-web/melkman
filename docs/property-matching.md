# Property matching

The `/matchproperties OFFICE_ID REQUIREMENT_ID` command ranks active properties in the selected office against one active customer's requirement.

## Scoring

The score is a weighted percentage over criteria that the customer actually specified:
- Deal type: 30
- Property type: 15 (when selected)
- Area range: 20 (when provided)
- Budget range: 20 (when provided)
- Neighborhood: 10 (when provided)
- Minimum bedrooms: 5 (when provided)

A missing property attribute fails that specified criterion rather than being assumed to match. Optional criteria that the customer did not provide are excluded from the denominator. The response lists matched and unmatched criteria so staff can explain each score.

Budget comparison uses total price for sale, pre-sale, and participation; monthly rent for rent; and mortgage amount for mortgage. This first version does not estimate rent/mortgage conversion and does not infer unknown prices. Scores are decision support, not a guarantee or an automated transaction decision.

Queries are scoped to one office, require active membership, use active properties only, and cap candidate retrieval at 200 and output at 50. Weights should be calibrated with agency feedback before operational reliance.
