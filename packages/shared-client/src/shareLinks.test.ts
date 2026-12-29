import { idFromLink, linkId, openedByLink } from './shareLinks';

const AIGUL = '1bfd0e3b-6fce-42a1-b439-6313af27112f';
const BEK = '52b03f66-08a1-4f0e-9c55-0d5a5ce0b6aa';
/** Hand-made ids of the example place: only the end differs. */
const FIRST = '7072696d-6572-4000-8000-0000000000a1';
const SECOND = '7072696d-6572-4000-8000-0000000000a2';
const BRANCHES = [{ id: 'fe1dde50-c04a-4b48-b215-bde72aa60625' }, { id: '0a1b2c3d-c04a-4b48-b215-bde72aa60999' }];
const STAFF = [{ id: AIGUL, branch_id: BRANCHES[1].id }, { id: BEK, branch_id: BRANCHES[0].id }];

describe('the id in a link', () => {
    test('is short and comes back whole', () => {
        for (const all of [[AIGUL, BEK], [FIRST, SECOND]]) {
            for (const id of all) {
                expect(linkId(id, all)).toHaveLength(8);
                expect(idFromLink(linkId(id, all), all)).toBe(id);
            }
        }
    });

    test('stays whole when another one ends alike', () => {
        const twin = `99999999-${AIGUL.slice(9)}`;
        expect(linkId(AIGUL, [AIGUL, twin])).toBe(AIGUL);
        expect(idFromLink(AIGUL, [AIGUL, twin])).toBe(AIGUL);
        // A card printed before the namesake came: nobody is guessed.
        expect(idFromLink(AIGUL.slice(-8), [AIGUL, twin])).toBeNull();
    });

    test('of somebody who left, a scrap and nothing mean nobody', () => {
        for (const value of [BEK.slice(-8), AIGUL.slice(-7), 'f', '', null, undefined]) expect(idFromLink(value, [AIGUL])).toBeNull();
    });
});

describe('what the page opens with', () => {
    const place = { branches: BRANCHES, staff: STAFF };

    test('a master is shown at the branch where they work now', () => {
        expect(openedByLink({ staff: linkId(AIGUL, [AIGUL, BEK]) }, place)).toEqual({ branch: BRANCHES[1].id, staff: AIGUL });
        expect(openedByLink({ staff: AIGUL, branch: 'closed-long-ago' }, place)).toEqual({ branch: BRANCHES[1].id, staff: AIGUL });
    });

    test('the branch of the link comes first, and services keep theirs', () => {
        expect(openedByLink({ staff: AIGUL, branch: BRANCHES[0].id }, place)).toEqual({ branch: BRANCHES[0].id, staff: AIGUL });
        expect(openedByLink({ staff: AIGUL, services: ['cut'] }, place)).toEqual({ branch: null, staff: AIGUL });
    });

    test('without a branch and a master the page decides itself', () => {
        expect(openedByLink({}, place)).toEqual({ branch: null, staff: null });
        expect(openedByLink({ staff: 'dismissed-master' }, place)).toEqual({ branch: null, staff: null });
    });
});
