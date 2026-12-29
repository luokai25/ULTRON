package app.ultron.mobile.ubuntu;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Finding skills in the offline library index ("name TAB description" per line). */
public final class UbuntuSkills {
    private UbuntuSkills() { }

    public static final String NAME = "[a-z0-9][a-z0-9-]{0,79}";

    /** Lines matching the most query words, names counting double. */
    public static List<String> search(String index, String query, int limit) {
        List<String> words = new ArrayList<>();
        for (String word : query.toLowerCase(Locale.ROOT).split("[^\\p{L}\\p{N}+#]+")) {
            if (word.length() > 1 && words.size() < 12) words.add(word);
        }
        List<String[]> found = new ArrayList<>();
        for (String line : index.split("\n")) {
            int tab = line.indexOf('\t');
            if (tab <= 0 || words.isEmpty()) continue;
            String name = line.substring(0, tab);
            String lower = line.toLowerCase(Locale.ROOT);
            int score = 0;
            for (String word : words) score += name.contains(word) ? 3 : lower.contains(word) ? 1 : 0;
            if (score > 0) found.add(new String[]{String.valueOf(score), name + " - " + line.substring(tab + 1)});
        }
        found.sort((a, b) -> Integer.parseInt(b[0]) - Integer.parseInt(a[0]));
        List<String> result = new ArrayList<>();
        for (String[] item : found) if (result.size() < limit) result.add(item[1]);
        return result;
    }
}
